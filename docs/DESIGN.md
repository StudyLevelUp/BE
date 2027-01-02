# Backend design notes: A/L Self-Study Course Marketplace (pilot)

This document records the decisions behind the backend: how the feature
specification and the database design were reconciled, the authorization
model, the gaps that needed new tables or columns, and how to bring an
existing database in line with the Prisma schema.

- Feature IDs (`S-AUTH-01`, `T-CRS-03`, …) come from the *Pilot Detailed
  Feature Specification*.
- The data model's source of truth is [`database/schema.sql`](../database/schema.sql),
  a 1:1 PostgreSQL translation of the DBML design. Everything this backend
  adds is in [`prisma/migrations/20261208000100_auth_and_gaps`](../prisma/migrations/20261208000100_auth_and_gaps/migration.sql)
  and is marked `[GAP]` in [`prisma/schema.prisma`](../prisma/schema.prisma).

---

## 1. Interpretation of ambiguities between the spec and the schema

| # | Topic | Spec / prompt says | Schema says | Decision |
|---|---|---|---|---|
| A1 | Partial unique indexes | One live reset token, one pending submission, one correct option, one open attempt | DBML lists `auth_tokens_one_live`, `course_submissions_one_pending`, `quiz_options_one_correct`, `quiz_attempts_one_open` as plain unique indexes (DBML cannot express `WHERE`) | Implemented as **partial** unique indexes (`WHERE consumed_at IS NULL`, `WHERE decision IS NULL`, `WHERE is_correct`, `WHERE submitted_at IS NULL`). Taken literally they would break the product, for example by allowing only one option per question. Prisma models them with the `partialIndexes` preview feature, so `migrate diff` shows no drift. |
| A2 | IDs | Prompt: "UUID params go through `ParseUUIDPipe`" | All entity ids are `BIGINT`/`INTEGER` identity columns; only `user_sessions.session_id` is a UUID | Route params use a `ParseBigIntPipe` that accepts positive decimal strings. ids are **serialised as strings** in JSON, so JavaScript never loses precision. `ParseUUIDPipe` is used for session and upload ids. |
| A3 | Admin role | `@Roles(ADMIN)`, a seeded back-office admin | `user_role` = `student`, `tutor` only; `course_submissions.reviewed_by` is free text | [GAP G1] adds `admin` to `user_role`. Admins have no profile table. `reviewed_by` stores the admin's email. Admins log in with `POST /auth/backoffice/login`. |
| A4 | Refresh-token storage | Row per token with `familyId`, `replacedById`, `lastUsedAt` | `user_sessions` has one hash, `last_seen_at`, no family | [GAP G3] adds `family_id`, `replaced_by_id`, `is_persistent`. `last_seen_at` is used as `lastUsedAt`. The access token's `sid` is the **family id**, which stays the same across rotations, so "log out this device" revokes the family. |
| A5 | Token hashing | SHA-256 of the raw token | `token_hash BYTEA UNIQUE` | Refresh tokens: HMAC-SHA-256 keyed with `JWT_REFRESH_SECRET`. Reset and invite tokens: HMAC-SHA-256 keyed with `TOKEN_HASH_SECRET`. A 6-digit SMS code is hashed together with the user id (`userId:code`), so two users with the same code cannot collide on the unique index. |
| A6 | Course review decision `rejected` | State machine `SUBMITTED → PUBLISHED \| CHANGES_REQUESTED` | `review_decision` has `rejected`, `course_status` has no `rejected` | `approved` → `PUBLISHED`. `changes_requested` → `CHANGES_REQUESTED`. `rejected` → `DRAFT`, or `UNPUBLISHED` for a course that was published before (A41); the decision and comment remain visible in the submission history. "Approve" and "publish" are the same back-office action, because there is no `approved` course status. |
| A7 | Structural edits after publish (T-PUB-05) | Typos go live; structural changes "blocked or flagged" | No flag column | `PUBLISHED`: text fields only; structural changes return `409 COURSE_STRUCTURE_LOCKED` ("unpublish to restructure"). `UNPUBLISHED`: all edits allowed, and a structural edit sets [GAP G7] `requires_review`. Republishing such a course needs a new submission; otherwise `UNPUBLISHED → PUBLISHED` is direct. `SUBMITTED`: read-only. |
| A8 | Visibility of unpublished courses | "Unpublished content is never visible to students"; "enrolled material accessible at all times" | — | `UNPUBLISHED` courses leave the catalogue and accept no new enrolments. **Actively enrolled students keep access to READY lessons in every status except `DRAFT`** (`PUBLISHED`, `UNPUBLISHED`, `SUBMITTED`, `CHANGES_REQUESTED`), as T-CRS-03 implies ("published courses with enrolled students are unpublished instead"): a published course that goes back to review must not lock out its students. Only a never-published course can be `DRAFT` (A41), so it never has enrolments. `DRAFT` lessons are never shown. |
| A9 | Lesson syllabus tags (T-STR-05, S-PLY-03) | "Tag lessons to syllabus unit and subunit" | `lessons` has no syllabus columns; `course_units.syllabus_unit_id` and `course_subunits.syllabus_subunit_id` do | A lesson **inherits** its labels from its course subunit and unit. Chapters and past-paper questions can carry their own `syllabus_subunit_id`. |
| A10 | Chapter "optional subunit link" | Link to a subunit | `video_chapters.syllabus_subunit_id` → **syllabus** subunit | The link is to the national syllabus subunit, not to a course subunit. |
| A11 | "Watched ≥ 90 %" | Track `watchedSeconds` | `lesson_progress` stores `resume_position_seconds`, `furthest_position_seconds` | Auto-complete when `furthest_position_seconds ≥ threshold × duration`. The heartbeat's `watchedSeconds` is the time watched since the previous heartbeat (capped) and only feeds `study_activity_days` (streaks, S-DASH-05). Seeking to the end counts as watched, which is acceptable because the spec allows manual completion anyway. |
| A12 | Option shuffle persistence | "Seeded and stored, so a refresh shows the same order" | `quiz_attempts.shuffle_seed`; `quiz_attempt_answers.display_position` | All answer rows are created when an attempt starts, with `display_position` (question order). Option order is derived deterministically from `shuffle_seed` and the question id, so no extra column is needed. |
| A13 | Quiz question deletion | Edit, delete, reorder | Answers → questions is `ON DELETE RESTRICT`; `archived_at` exists | Questions without answers are deleted. Answered questions are **archived** through a Prisma client extension (the only soft-delete column; the schema has no `deleted_at`). Archived questions are excluded from new attempts and from publish validation. |
| A14 | Course rating aggregate | Keep avg, count and stars up to date | Nothing cached | [GAP G8] `course_rating_stats`, updated in the same transaction as every review write. Hidden reviews ([GAP G9]) are excluded. |
| A15 | Search (S-CAT-03) | Sinhala-safe `ILIKE`/trigram | `courses.search_vector` and GIN indexes exist, but nothing fills the column | [GAP G10] trigger fills `search_vector` with the `simple` config (no stemming, so it is safe for Sinhala). The query combines `search_vector @@ plainto_tsquery('simple', q)` with `ILIKE` on the title, tutor display name and unit/subunit/lesson titles. Create the database with a UTF-8 locale (the Docker image does) so `pg_trgm` indexes Sinhala characters. Every search word must be found somewhere in the course (title, descriptions, subject names and code, tutor, exam year, medium, outcomes, outline and syllabus titles); Sinhala joiners (ZWJ/ZWNJ) are ignored and short subject names (`maths`) match. Search reads only `courses.search_text` (that text, normalised) and `courses.search_sound` (romanised and loosened, for Singlish), both trigram-indexed, so it stays an index lookup as courses grow: `LIKE` for exact words, a whole-word sound regex, and `<%` word similarity for misspellings (words of 6+ letters; threshold 0.55 set as the database default by the migration, 0.6 for Sinhala). Triggers on courses, outcomes, units, subunits, lessons, subjects, tutor profiles and syllabus titles set `search_stale_at`; `CourseSearchIndexService` rebuilds only those courses every 30 seconds, and checks all courses once at start-up. |
| A16 | "Coming soon" courses | Coming-soon courses and subjects | `coming_soon_items` is a separate table, not a course status | The catalogue returns `coming_soon_items`. The seed's "coming soon course" is a row there, not a `courses` row. |
| A17 | Registration "school" | Free-text optional field | `student_profiles.school_id` → `schools(name, district_id)` | The client sends `districtId` and optional `schoolName`; the school is found or created by (name, district). `GET /public/districts` and `GET /public/schools?districtId=&q=` support pickers. |
| A18 | Changing contact details | View/edit profile | Email/phone are login identifiers; verification needs mail/SMS | Profile edits cover name, school, district, A/L year, medium, stream and language. Changing the login email/mobile is out of scope for the pilot (no mail service to verify it). |
| A19 | Tutor invitations | Single-use invite token, 7 days | `auth_tokens(purpose = tutor_invite)`, `users.account_status = invited` | Back office creates `users(role = tutor, account_status = invited, email)` and an invite token, emails the link and returns it. Accept-invite sets the password, activates the account and creates `tutor_profiles` (`approval_status = pending`). |
| A20 | Account deletion (S-AUTH-08) | Delete or anonymise | Cascades: users → student_profiles → enrolments → progress/attempts/reviews/notes | Students only: a hard delete of the user row cascades everything personal. `problem_reports`/`platform_feedback` keep their text with `reporter_id/user_id = NULL`. Tutors are deleted by the team (their courses are `RESTRICT`). |
| A21 | Notifications table | Out of scope (T-NOT-01/02) | `notifications` table exists | Mapped in Prisma so the schema matches the database; no module reads or writes it. |
| A22 | Video playback protection | Signed URLs for the HLS manifest | Private bucket; HLS playlists reference segments by relative path | Signing only the manifest would not work, because segments in a private bucket would return 403. The API serves the HLS playlists itself (`GET /media/playback/:token/*`) and rewrites every segment line to a presigned URL (10 min). The opaque playback token is a short-lived JWT scoped to one video (its own audience, so access tokens and playback tokens never mix), so `hls.js` needs no auth header. Its lifetime, and that of the segment URLs, is the 10-minute TTL **plus the video's duration** (capped at 6 hours): players fetch variant playlists lazily and segments for as long as the video plays, so 10-minute links would stop a long lesson half way. `API_PUBLIC_URL` makes the playlist URL absolute, because the apps run on other origins. |
| A23 | Course completion after content changes | "Completion is computed when all ready lessons are complete and all required quizzes are passed" | `enrolments.completed_at` | Recomputed in the same transaction as every lesson completion (and, from Phase 4, every quiz submission). It is **sticky**: once set, it is not cleared when the tutor adds lessons later or the student marks a lesson incomplete. A course with no ready lessons is never complete. Required quizzes are always course-level (`practice_quiz_not_required` check). |
| A24 | Lesson views (T-INS-05) and "continue learning" (S-CAT-07) | Track opens | `lesson_progress.first_opened_at`, `last_opened_at` | `GET /student/lessons/:id` records the open (upsert). This is a deliberate side effect of the read: lessons without video (notes, PDFs) need it too. "Continue learning" returns the lesson opened last, or the next unfinished lesson when that one is complete. |
| A25 | Heartbeat details (S-PLY-07) | `{ positionSeconds, watchedSeconds }` | — | One `INSERT … ON CONFLICT` keeps `furthest_position_seconds` monotonic (`GREATEST`), so heartbeats arriving out of order cannot move it back. The position is clamped to the video duration. A resume position within 10 s of the end is stored as 0 (rewatching starts at the beginning). One heartbeat credits at most 120 s of study time. |
| A26 | Unenrol and re-enrol (S-ENR-04) | Unenrol | `enrolments.status`, one row per student and course | Unenrolling keeps progress, notes and attempts. Enrolling again reactivates the same row (200, not 201), so they come back. `UNPUBLISHED` courses accept no new or renewed enrolments (`409 COURSE_NOT_ENROLLABLE`). |
| A27 | Catalogue visibility of tutors | Suspended tutors | `tutor_profiles.approval_status` | A course is in the catalogue only while its tutor is `approved`; the public tutor profile has the same rule. Suspending a tutor removes their courses from browsing at once; enrolled students keep access (A8). |
| A28 | Public reviewer names | Reviews are public; students are often minors | `student_profiles.full_name` | Reviews show the first name and the first letter of the last name ("Kasun P.", "කසුන් පෙ.", split by grapheme so Sinhala vowel signs stay attached). |
| A29 | Quiz edits under the course rules (T-PUB-02/05) | Edit quizzes freely | `courses.status` | Creating, deleting, publishing quizzes and adding, removing or reordering questions are **structure** edits. Title, instructions, question/explanation wording and images are **text** edits. `PATCH /tutor/quizzes/:id` is text unless it sends pass mark, required flag, shuffle flags or time limit, which change grading and are structure. On a published course only text edits are allowed (`409 COURSE_STRUCTURE_LOCKED`); on an unpublished course structure edits set `requires_review`. |
| A30 | Editing answered questions | Edit questions | `quiz_attempt_answers` → options `RESTRICT` | Once a question is part of any attempt (an answer row exists, answered or not), its options cannot be added, removed, reordered or have the correct answer changed (`409 QUIZ_QUESTION_LOCKED`); only their wording can be fixed, sending the same option ids. Otherwise past results would change meaning. The tutor deletes (archives) the question and adds a new one instead. A quiz with attempts cannot be deleted (`409 QUIZ_HAS_ATTEMPTS`); it can be unpublished. |
| A31 | Published quizzes stay valid (T-QZ-07) | Validate on publish | `quizzes.status` | Every builder write to a `PUBLISHED` quiz re-runs the publish validation inside its transaction and is rolled back with `409 QUIZ_NOT_PUBLISHABLE` (problems in `details`) if the quiz would become invalid, e.g. deleting its last question. |
| A32 | Attempt lifecycle (S-QZ-02/03/13) | Start or resume; server-side timer | `quiz_attempts.deadline_at`, `quiz_attempts_one_open` | `POST …/attempts` returns the open attempt (200) or creates one (201): attempt number max + 1, a random seed, the pass mark copied from the quiz, `deadline_at = started_at + time limit`, and one answer row per active question (shuffled order when enabled). Two simultaneous starts cannot both create one (partial unique index; the loser returns the winner's attempt). Autosaves up to 5 s after the deadline are accepted; later ones get `409 QUIZ_ATTEMPT_EXPIRED`. An expired open attempt is submitted as it stands when the student next starts the quiz; a client can also submit it at any time. Questions added after an attempt starts are not part of it. |
| A33 | Scoring and submission (S-QZ-04..08) | Server-side scoring, idempotent submit | `quiz_attempts.*_count`, `score_percent`, `passed` | Submit locks the attempt row (`FOR UPDATE`, the same lock autosave takes), grades every answer row (unanswered = wrong), stores the score rounded to 2 decimals, `passed = score >= pass mark of the attempt`, and recomputes course completion in the same transaction. A repeated submit returns the stored result. `suggestedLessons` (only when failed) lists, in question order and without duplicates, each wrongly answered question's review lesson, else the practice quiz's lesson, whichever is `READY`. `courseCompleted` reports the enrolment's (sticky) state. |
| A34 | Answers before submission | "Never sent before submission" | — | Students get questions through `StudentQuizQuestionDto`/`StudentQuizOptionDto`, which do not declare `isCorrect` or `explanation`; with `excludeAll` serialization an undeclared field cannot be sent. The review endpoint refuses unsubmitted attempts (`409 QUIZ_ATTEMPT_NOT_SUBMITTED`). The tutor preview uses the same student DTOs. Resuming a submitted attempt returns `409 QUIZ_ATTEMPT_ALREADY_SUBMITTED`. |
| A35 | CSV import (T-QZ-05) | Import with row-level errors | — | Columns `question, option_1..option_5, correct, explanation, review_lesson_id`; `correct` is 1-5 or A-E; UTF-8 with or without BOM; at most 200 rows and 1 MB. **All or nothing**: any problem rejects the file with 400 and `details: [{ row, column?, message }]` (row 1 = header), so fixing and re-uploading never duplicates questions. |
| A36 | Reviews and rating stats (§8.4) | One review per student; aggregate kept current | `course_reviews.enrolment_id` unique; `course_rating_stats` | `/student/courses/:courseId/review` (GET state, POST, PATCH, DELETE) needs an active enrolment; with `REVIEW_REQUIRES_COMPLETION=true` creating also needs a completed course (`403 REVIEW_NOT_ALLOWED`). A duplicate is `409 REVIEW_ALREADY_EXISTS`. Every change rebuilds the course's stats row from the visible (not hidden) reviews in the same transaction, after locking it, so concurrent reviews cannot lose updates. Back-office moderation (Phase 6) uses the same `RatingStatsService`. |
| A37 | Problem reports (S-RAT-05) | Report a lesson or question | `problem_reports` (exactly one target by convention) | Exactly one of `lessonId`, `quizQuestionId`, `pastPaperQuestionId` (`400 REPORT_TARGET_INVALID`). The student must be able to open the target (active enrolment, ready lesson, published quiz) or, for a question since removed by the tutor, have answered it; otherwise 404. Students list their own reports. Feedback (S-RAT-06) is open to students and tutors. Nothing is e-mailed: reports surface in tutor insights and the back office (Phase 6). |
| A38 | Prisma logging | — | — | Prisma's own `error` log channel is off: it prints failed invocations (including expected unique violations mapped to 409) and sometimes argument values. Errors still propagate; `AllExceptionsFilter` logs real failures through pino. Prisma 7's query interpreter resolves nested relation selects in parallel on a transaction's connection, which triggers a `pg` 8 deprecation warning ("client.query() when the client is already executing a query"); pg 8 queues these queries correctly, so it is harmless, and it must be revisited before upgrading to pg 9. |
| A39 | Video lifecycle (T-VID-01..03, 06, 09) | Resumable direct upload, processing status | `videos`, `upload_sessions`, `video_renditions` | `POST /tutor/video-uploads` validates type (415) and size against config, creates the video (`UPLOADING`) and an S3 multipart upload under `videos/<id>/source/`; part size is `UPLOAD_PART_SIZE_MB`, raised so there are at most 10,000 parts. The client asks for part URLs, PUTs parts straight to storage, can resume (`GET` lists uploaded parts) and calls `complete`, which checks that every part is there and the sizes add up, then sets `PROCESSING` and starts the `VideoProcessingProvider`. `complete` is idempotent; abandoned sessions are aborted hourly. The **local** provider (development only; refused in production) writes a one-rendition HLS playlist pointing at the source and marks the video `READY` with the client's duration. The **webhook** provider expects an external pipeline to call `POST /media/video-webhook`, signed `sha256=HMAC(secret, "<ts>.<raw body>")` with ±5 min tolerance; output keys must lie under `videos/<id>/`. A video is uploaded first and then attached (`PUT /tutor/lessons/:id/video`, `PUT /tutor/courses/:id/preview-video`); one video serves one place (`409 VIDEO_IN_USE`), `FAILED`/`UPLOADING` videos cannot be attached (`409 VIDEO_NOT_READY`). Replacing or removing a video deletes its rows and every storage object under its folder. |
| A40 | Shared files and deletion | Clean up replaced files | `media_files` referenced from many tables | A file row is removed only when nothing references it any more (one `DELETE … WHERE NOT EXISTS (…every referencing table…)`), after the transaction commits; storage objects follow. Duplicated courses therefore share thumbnails, PDFs and images safely. Storage clean-up is best-effort and never fails the request. Upload file names are read as UTF-8 (Sinhala names survive). |
| A41 | Course status machine (T-PUB-02..05) | `DRAFT → SUBMITTED → PUBLISHED \| CHANGES_REQUESTED`, `PUBLISHED ↔ UNPUBLISHED` | `courses.status`, `requires_review`, `published_at`, `course_submissions` | One pure function (`courseTransition`) decides every change; anything else is `409 COURSE_INVALID_STATUS_TRANSITION`. Submit: from `DRAFT`/`CHANGES_REQUESTED`, or from `UNPUBLISHED` when structure changed (`requires_review`); it locks the course row, re-checks the readiness checklist (`409 COURSE_NOT_READY` with the failing items) and opens a submission. Withdraw (tutor, before a decision) and reject (team) return to `DRAFT`, or to `UNPUBLISHED` if the course was ever published, so a once-published course never looks unpublished-and-new. Republish (`UNPUBLISHED → PUBLISHED`) needs no review only while `requires_review` is false. Approve and request-changes are back-office actions (Phase 6). Withdrawing deletes the open submission row; decided submissions are history. Submitting and republishing need an approved tutor (403 otherwise). |
| A42 | Edit kinds (T-PUB-02/05) | "Published courses allow text edits" | — | **Structure**: creating, deleting and reordering units, subunits, lessons; lesson visibility, free-preview flag, past-paper display mode; attaching or removing videos; deleting and reordering attachments and past-paper questions; course subject, exam year, stream, medium, display mode. **Text**: titles, descriptions, learning outcomes, syllabus tags, thumbnail, question PDF, preview video, adding, renaming and replacing attachments, adding and editing past-paper questions and chapters, questions inside a video. `SUBMITTED` allows nothing (`409 COURSE_LOCKED_FOR_REVIEW`); `PUBLISHED` allows text only (`409 COURSE_STRUCTURE_LOCKED`); `UNPUBLISHED` allows both and sets `requires_review` on a structure edit. Deleting a unit, subunit or lesson is refused while students have attempted a quiz inside it (`409 CONTENT_HAS_STUDENT_ACTIVITY`). |
| A43 | Course delete, slug, duplicate, subject (T-CRS-01..07) | Delete only when draft; duplicate as draft | `courses.slug` unique | The slug is made once from the ASCII part of the title (else the subject code) plus a random suffix on collision, and never changes, so shared links keep working. Delete is allowed only for a course that was never published and has no enrolments (`409 COURSE_DELETE_NOT_ALLOWED`; unpublish instead). Duplicate copies everything in one transaction **except videos and chapter links** (a video serves one lesson): lessons that had a video become `DRAFT` without one; quizzes copy their active questions; files are shared (A40). Changing the subject is refused while any unit, subunit, chapter or past-paper question carries a syllabus tag of the old subject. |
| A44 | Qualification verification (T-QUA-01..09) | Private supporting documents | `tutor_qualifications.verification_status`, `qualification_documents` | Years: start 1950 to this year; end required unless currently studying, not before the start, at most 10 years ahead. Uploading a document (PDF or image, at most 5, private, owner and team only) moves `UNVERIFIED`/`REJECTED` to `PENDING`; removing the last one returns to `UNVERIFIED`. Changing a verified qualification's type, title, institution or years sends it back to `PENDING` (or `UNVERIFIED` without documents), so a verified badge always describes what the team checked. |
| A45 | Chapters and past-paper questions (T-VID-04/05, T-PPQ-01..04) | Chapters inside the video; PPQ linked to a chapter | `video_chapters (video_id, start_seconds)` unique; `past_paper_questions.chapter_id` unique | Chapters need a `READY` video (the duration is provisional until then) and `start_seconds < duration`; equal times are `409 CHAPTER_TIME_TAKEN`. Syllabus tags on chapters need the video to belong to a course. A past-paper question has text, an image or both (database check); it is created as JSON or multipart with an optional image. Year 1980 to this year; one question per year and number per lesson (`409 PAST_PAPER_QUESTION_EXISTS`); its chapter must belong to the lesson's video and not be linked to another question (`409 CHAPTER_ALREADY_LINKED`). Deleting a chapter unlinks the question (`ON DELETE SET NULL`). The display mode is the lesson's, else the course's. |
| A46 | Insight figures (T-INS-01..06) | Counts, averages, rates | `enrolments`, `lesson_progress`, `quiz_attempts`, `quiz_attempt_answers`, `course_rating_stats`, `problem_reports` | One aggregate query per figure (`groupBy`, or typed `$queryRaw` for `COUNT(DISTINCT …)`/`FILTER`), never a loop over rows. **Completion rate** = enrolments with `completed_at` / all enrolments ever (completion is sticky, A23). **Lesson views** = students who opened the lesson at least once (`lesson_progress` rows, kept after unenrolling); lesson completion rate = completions / views. **Quiz figures** use submitted attempts only: average score, pass rate = passed attempts / attempts, plus distinct students and students who passed. **Hardest questions**: wrong-answer rate in submitted attempts, unanswered counting as wrong (as in scoring); `minAnswers` (default 5) hides tiny samples; archived questions are included and flagged; the wrong option chosen most is shown with its letter. **Open reports** = `OPEN` + `IN_REVIEW`. Rating figures come from the cached `course_rating_stats` (visible reviews only). |
| A47 | Tutor view of students (privacy) | Reviews, reports | — | Tutors see reviewers by first name and initial (A28), never the full name, and never who filed a report. Hidden reviews are invisible to tutors and cannot be replied to (404). One public reply per review (`PUT` creates or edits, `DELETE` removes). |
| A48 | Back-office identity and audit | §8.6 | `users.role = admin`, `course_submissions.reviewed_by` | Admins are created by the seed (Phase 7) or SQL; there is no admin self-service. Every back-office write logs `"<action> by admin <id>"` with ids only. `reviewed_by` stores the deciding admin's e-mail (A3) and is never returned to tutors. |
| A49 | Back-office actions | Invite, approve/suspend, verify, decide, moderate | `tutor_profiles.approval_status`, `tutor_qualifications.verification_status`, `course_reviews.hidden_*`, `problem_reports.status` | **Invite** emails the single-use link and returns it (`emailSent: false` when the email failed); re-inviting an invited address replaces the link; an existing account is `409 ACCOUNT_ALREADY_EXISTS`. **Approve** also reinstates a suspended tutor. **Suspend** sets `approval_status = suspended` only: the tutor can still sign in and see their work, but their courses and public profile leave the catalogue (A27) and they cannot submit or publish; enrolled students keep access. Both take effect at once (the guard reads the database, not the token). **Verify** sets `VERIFIED` (stamps `verified_at`) or `REJECTED`. **Course decision** (`APPROVED` = publish, A6) runs through `courseTransition` on a locked row, needs a pending submission, requires a comment unless approving, and re-checks the readiness checklist on approval (the tutor may have been suspended meanwhile); the first approval sets `published_at`, every approval clears `requires_review`. **Hide/unhide** a review recomputes `course_rating_stats` in the same transaction. **Report status**: `RESOLVED`/`DISMISSED` stamp `resolved_at`, reopening clears it. **Feedback** is listed with the sender's role only. The team can play any processed video while reviewing (`GET /backoffice/videos/:id/playback`). |
| A50 | Health check | `GET /health` with a DB check (terminus) | — | Outside `/api/v1`, public, not rate-limited, not request-logged. A custom indicator runs `SELECT 1` through the app's Prisma 7 client with a 3 s timeout (terminus' Prisma indicator expects a plain client). 200 `{ status: "ok", details: { database: { status: "up", responseTimeMs } } }`; 503 in the standard error shape when the database is unreachable, with the cause only in the server log. |
| A51 | Demo data (Phase 7) | Seed: admin, tutors, subjects, courses, quiz, students | All existing tables | `prisma/seed.ts` writes through its own Prisma 7 client in one transaction and is idempotent (marker course slug). Subjects, districts and syllabus come from the init migration; the seed adds syllabus topics it needs. Seeded videos are `READY` rows without media files, so their playback returns 404. Refused under `NODE_ENV=production` unless `SEED_ALLOW_PRODUCTION=true`. |
| A52 | Test strategy (Phase 7) | Unit + e2e | — | Unit tests cover the pure rules and guards without a database. E2E tests boot the real `AppModule` against `TEST_DATABASE_URL` (refused if it is `DATABASE_URL`) with in-memory storage, and build every fixture through the API except the back-office admin. They only add rows with unique identities and never truncate, so a shared test database stays usable. |

---

## 2. Roles and permissions

`Role` = `STUDENT | TUTOR | ADMIN`. Visitors are anonymous (`@Public()` /
`@OptionalAuth()`). Permissions use `resource:action[:scope]`. The map lives
in `src/common/authorization/permissions.ts`. Call sites only reference
`Permission.*`, so the map can later be loaded from the database without
touching controllers.

`:own` and `:enrolled` scopes are checked again at resource level by
`OwnershipGuard` (resolver registry, returns 404 for other people's
resources) and `EnrolmentGuard`.

| Permission | Visitor | Student | Tutor | Admin | Notes |
|---|:-:|:-:|:-:|:-:|---|
| `catalogue:read` | ✔ | ✔ | ✔ | ✔ | Published courses, coming soon, quotes, public tutor profiles |
| `account:read:own` / `account:update:own` | | ✔ | ✔ | ✔ | `/auth/me`, change password, logout-all |
| `account:delete:own` | | ✔ | | | S-AUTH-08 |
| `profile:read:own` / `profile:update:own` | | ✔ | ✔ | | Student or tutor profile, photo |
| `enrolment:create` / `enrolment:delete:own` | | ✔ | | | S-ENR-01..04 |
| `lesson:read:enrolled` | | ✔ | | | + `EnrolmentGuard` |
| `progress:read:own` / `progress:update:own` | | ✔ | | | Dashboard, heartbeat, mark complete |
| `note:manage:own` | | ✔ | | | S-PLY-14 |
| `quiz:attempt` | | ✔ | | | + enrolment; answers hidden until submit |
| `review:create` / `review:update:own` / `review:delete:own` | | ✔ | | | S-RAT-01..03 |
| `report:create` | | ✔ | | | S-RAT-05 |
| `feedback:create` | | ✔ | ✔ | | S-RAT-06 |
| `qualification:manage:own` | | | ✔ | | Includes achievements, documents |
| `course:create` | | | ✔ | | Drafts allowed while tutor is pending |
| `course:read:own` / `course:update:own` / `course:delete:own` | | | ✔ | | + `CourseEditableGuard` |
| `course:submit:own` | | | ✔ | | + `@ApprovedTutorOnly()` (T-AUTH-06) |
| `course:unpublish:own` | | | ✔ | | T-PUB-04 |
| `curriculum:manage:own` | | | ✔ | | Units, subunits, lessons, chapters, attachments, past-paper questions |
| `media:upload` | | | ✔ | | Videos, thumbnails, documents |
| `quiz:manage:own` | | | ✔ | | Builder, CSV import, preview |
| `insights:read:own` | | | ✔ | | T-INS-01..06 |
| `review:reply:own` | | | ✔ | | T-INS-07 |
| `report:read:own-courses` | | | ✔ | | T-INS-06 |
| `tutor:invite` / `tutor:approve` / `tutor:suspend` | | | | ✔ | Back office |
| `qualification:verify` | | | | ✔ | T-QUA-07 badge |
| `course:review` / `course:publish` | | | | ✔ | Approve, request changes, reject |
| `review:moderate` | | | | ✔ | Hide/unhide a review |
| `report:manage` | | | | ✔ | Change report status; read pilot feedback |
| `content:manage` | | | | ✔ | "Coming soon" items and motivational quotes |

---

## 3. P2 features: implemented or skipped

The rule from the brief: implement a P2 only when `schema.sql` already has
its tables. P2 features that need no tables are implemented when the prompt
asks for them.

| ID | Feature | Status |
|---|---|---|
| S-AUTH-08 | Delete account | Implemented (cascades, no new table) |
| S-PRO-03 | Profile photo | Implemented (`photo_file_id`) |
| S-CAT-04 | Sort newest / highest rated | Implemented (uses [GAP G8] cache) |
| S-ENR-04 | Unenrol | Implemented (`enrolments.status`) |
| S-DASH-05 | Study streak / time | Implemented (`study_activity_days`) |
| S-PLY-14 | Personal notes | Implemented (`lesson_notes`) |
| S-QZ-13 | Quiz timer | Implemented (`time_limit_seconds`, `deadline_at`) |
| T-PRO-05 | Social links | Implemented (`tutor_social_links`) |
| T-QUA-05 | Reorder qualifications | Implemented (`sort_order`) |
| T-QUA-07 | Verified badge | Implemented (`verification_status`) |
| T-CRS-07 | Duplicate course | Implemented (deep copy in one transaction) |
| T-STR-07 | Free preview lesson | Implemented (`is_free_preview`) |
| T-VID-09 | Video thumbnail | Implemented (`videos.thumbnail_file_id`; provider may also set it) |
| T-QZ-05 | CSV import | Implemented (row-level errors) |
| T-INS-07 | Reply to review | Implemented (`review_replies`) |
| **T-NOT-02** | New-review notification | **Skipped**: notifications are out of scope |
| **T-NOT-01** (P1) | Approval notification | **Skipped**: out of scope by instruction. The tutor sees status and comment in the course list instead (T-PUB-03). |
| **S-CRS-07** | Share course link | **No backend work**: courses have a stable public `slug` endpoint; sharing is a front-end action |

Front-end-only items with no API surface: S-CAT-08, S-PLY-05, S-PPQ-04, §3.10.

---

## 4. Gap analysis: spec features with no home in the original schema

| Gap | Spec IDs | What is missing | Minimal addition (migration `20261208000100_auth_and_gaps`) |
|---|---|---|---|
| G1 | §8.6 back office | An admin identity | `ALTER TYPE user_role ADD VALUE 'admin'` |
| G2 | S-AUTH-02, T-AUTH-02, hardening | Per-account lockout | `users.failed_login_count`, `users.locked_until` |
| G3 | S-AUTH-03/05, T-AUTH-03 | Token family, successor link, persistent flag for rotation and reuse detection | `user_sessions.family_id`, `.replaced_by_id` (self-FK), `.is_persistent` + indexes |
| G4 | S-AUTH-04, T-AUTH-04 | Code attempt counter (max 5) | `auth_tokens.attempt_count` |
| G5 | T-VID-01/02 | Resumable multipart upload state | `upload_sessions` table + `upload_status` enum |
| G6 | T-VID-02 | External processing job id for webhooks | `videos.provider_job_id` (unique) |
| G7 | T-PUB-05 | "Structural change needs re-review" flag | `courses.requires_review` |
| G8 | S-CAT-01/04, S-CRS-05, T-CRS-06, T-INS-02 | Cached rating aggregate with star breakdown | `course_rating_stats` table |
| G9 | §8.6 moderation | Hide a review without deleting it | `course_reviews.hidden_at`, `.hidden_reason` |
| G10 | S-CAT-03 | Something that fills `courses.search_vector`; tutor-name trigram index | Trigger `courses_search_vector_trg`; GIN trigram index on `tutor_profiles.display_name` |
| G11 | T-INS-06 | Indexes for reports per question | `problem_reports(quiz_question_id)`, `problem_reports(ppq_id)` |
| G12 | T-INS-03/04 | Quiz statistics read only submitted attempts | Partial index `quiz_attempts(quiz_id, submitted_at) WHERE submitted_at IS NOT NULL` (migration `20261208000200_insights_indexes`) |
| G13 | T-INS-06, §8.6 | Report lists by status, newest first | `problem_reports(status, created_at DESC)` (same migration) |
| G14 | §8.6 | Review queue of pending submissions | Partial index `course_submissions(submitted_at) WHERE decision IS NULL` (same migration) |

Already covered by the original schema (no gap): video chapters
(`video_chapters`), quiz attempt answers (`quiz_attempt_answers`), lesson
progress and resume position (`lesson_progress`), problem reports
(`problem_reports`), pilot feedback (`platform_feedback`), tutor invitations
and password reset (`auth_tokens` + `account_status = invited`), streaks
(`study_activity_days`), notes (`lesson_notes`), review replies
(`review_replies`), quotes (`motivational_content`), coming soon
(`coming_soon_items`).

---

## 5. Bringing an existing database in line with the Prisma schema

Prisma 7 reads `DATABASE_URL` through `prisma.config.ts`, so copy
`.env.example` to `.env` (or export the variable) first.

### Option A: fresh database (recommended)

```bash
npx prisma migrate deploy      # applies 20261208000000_init, then the gap and index migrations
npx prisma db seed             # optional demo data
```

### Option B: the database was already created from `database/schema.sql`

Mark the baseline as applied without running it, then apply only the gaps:

```bash
npx prisma migrate resolve --applied 20261208000000_init
npx prisma migrate deploy
```

### Check for drift

```bash
# Database vs. schema.prisma: must print "-- This is an empty migration."
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script

# Optional: introspect into a scratch file to compare by eye (does not touch schema.prisma)
npx prisma db pull --print > /tmp/introspected.prisma
```

The diff check was run against PostgreSQL (Prisma's local `prisma dev`
server) after `migrate deploy`. It reported no differences, including the
partial unique indexes, trigram operator classes, sort orders and composite
foreign keys.
