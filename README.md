# A/L Self-Study Course Marketplace: API

REST API for the pilot's **Student App** and **Tutor App** (and a minimal
back office for the team). NestJS 12, Prisma 7, PostgreSQL 17, S3-compatible
storage.

- Interactive API docs (Swagger): `http://localhost:3000/api/docs`
  (OpenAPI JSON at `/api/docs/openapi.json`; set `SWAGGER_ENABLED=false` to hide).
- OpenAPI 3 spec file: [`docs/openapi.json`](docs/openapi.json), for client
  generators and API tools (Postman, Insomnia). Regenerate it with
  `npm run openapi` after changing an endpoint or DTO.
- Design decisions, roles and permissions, gap analysis and schema notes:
  [`docs/DESIGN.md`](docs/DESIGN.md).
- Feature IDs such as `S-AUTH-01` or `T-PUB-03` refer to the *Pilot Detailed
  Feature Specification*; `§8.6` refers to the back-office section of the brief.

---

## Contents

1. [Quick start](#1-quick-start)
2. [Demo accounts (seed data)](#2-demo-accounts-seed-data)
3. [Scripts and tests](#3-scripts-and-tests)
4. [Docker](#4-docker)
5. [Authentication: guide for front-end developers](#5-authentication-guide-for-front-end-developers)
6. [API conventions](#6-api-conventions)
7. [Endpoint reference](#7-endpoint-reference)
8. [Email and Google sign-in](#8-email-and-google-sign-in)
9. [Package versions](#9-package-versions)
10. [Known limitations](#10-known-limitations)

---

## 1. Quick start

Requirements: **Node 26** (see `.nvmrc`), **Docker** (for PostgreSQL and MinIO).

```bash
# 1. Install dependencies
npm ci

# 2. Configuration: the defaults match docker-compose.yml
cp .env.example .env
#    For anything but a local machine, replace the four secrets:
#    openssl rand -base64 48

# 3. Start PostgreSQL 17 and MinIO (creates the `al-courses` bucket and the
#    `alcourses_test` database for the e2e tests)
docker compose up -d

# 4. Create the schema and the Prisma client
npx prisma migrate deploy
npx prisma generate

# 5. Optional: demo data (section 2)
npm run db:seed

# 6. Run the API with reload on change
npm run start:dev
```

Check it: `curl http://localhost:3000/health` returns `{"status":"ok",...}`.

**Without Docker:** `npx prisma dev` starts a local Prisma Postgres server and
prints a `DATABASE_URL` to put in `.env`. Storage still needs an S3-compatible
service (MinIO, Tigris, Cloudflare R2 or AWS S3) for uploads and playback.
For Tigris, see the settings in `.env.example`.

**Starting over:** `npx prisma migrate reset` drops the development database,
re-applies every migration and runs the seed. It deletes all data in that
database.

**An existing database created from `database/schema.sql`:** see
[DESIGN.md §5](docs/DESIGN.md#5-bringing-an-existing-database-in-line-with-the-prisma-schema)
for the baseline commands (`prisma migrate resolve --applied ...`).

---

## 2. Demo accounts (seed data)

`npm run db:seed` (also run by `prisma migrate reset`) creates a small,
realistic data set. It is idempotent: a second run detects the data and does
nothing. It refuses to run with `NODE_ENV=production` unless
`SEED_ALLOW_PRODUCTION=true`.

| Who | Login | Password (default) | Login endpoint |
|---|---|---|---|
| Back-office admin | `admin@example.com` (`SEED_ADMIN_EMAIL`) | `Admin#Colombo2026` (`SEED_ADMIN_PASSWORD`) | `POST /api/v1/auth/backoffice/login` |
| Tutor, approved (Physics) | `saman.tutor@example.com` | `Demo#Kandy2026` (`SEED_DEMO_PASSWORD`) | `POST /api/v1/auth/tutor/login` |
| Tutor, approved (Combined Maths) | `dilini.tutor@example.com` | same | same |
| Tutor, pending approval (Chemistry) | `ruwan.tutor@example.com` | same | same |
| Student who completed Physics | `+94771000001` (or `0771000001`) | same | `POST /api/v1/auth/student/login` |
| Student part-way through Physics, enrolled in Maths | `+94771000002` | same | same |
| Student who completed Maths | `+94771000003` | same | same |

The data set includes:
- **Subjects:** Combined Maths, Physics, Chemistry (plus the other subjects and
  districts from the initial migration).
- **Courses:** two published courses, each with units, subunits, lessons,
  video chapters and past-paper questions. Physics has a required quiz with
  10 MCQs and a practice quiz; Maths has a required quiz with 5 MCQs. There is
  also one draft course per tutor and one "coming soon" entry.
- **Student activity:** enrolments, lesson progress, quiz attempts (failed and
  passed), reviews with a tutor reply, a note, study days, a problem report,
  pilot feedback and motivational quotes.

The seeded videos are `READY` database rows **without files in storage**.
Their course pages, outlines and progress work, but playing them returns 404.
To watch a video, upload a real one through the Tutor App flow (section 6.4).

---

## 3. Scripts and tests

| Command | What it does |
|---|---|
| `npm run start:dev` | API with reload on change |
| `npm run build` / `npm run start:prod` | Compile to `dist/` (runs `prisma generate` first) / run the build |
| `npm run typecheck` | `tsc --noEmit` over `src`, `test` and `prisma` |
| `npm run lint` / `npm run lint:fix` | ESLint + Prettier |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | End-to-end tests against `TEST_DATABASE_URL` |
| `npm run db:seed` | Demo data |
| `npm run openapi` | Build, then write the OpenAPI spec to `docs/openapi.json` |
| `npx prisma migrate dev --name <change>` | Create a migration after editing `schema.prisma` |
| `npx prisma studio` | Browse the database |

### Unit tests (`src/**/*.spec.ts`)

No database or network. They cover refresh-token rotation and reuse
detection, `PermissionsGuard`, the ownership resolvers and guard (404 rather
than 403), quiz scoring and the pass rule, course completion, the readiness
checklist, the course status state machine, and a serialization test proving
that `isCorrect` and explanations never reach a student before submission.

### End-to-end tests (`test/e2e/*.e2e-spec.ts`)

These boot the real `AppModule` over HTTP (supertest). Object storage is
replaced by an in-memory fake, so MinIO is not needed. Flows covered:

- student register → login → refresh → logout (browser cookie), plus
  refresh-token reuse detection (mobile);
- enrol → watch to 90% → lesson auto-completes;
- take quiz → fail → retry → pass → course completed;
- tutor accepts invite → creates course → readiness fails → completes items → submits;
- a student fetching a lesson of a course they are not enrolled in (404);
- a tutor editing another tutor's course (404).

```bash
# TEST_DATABASE_URL is in .env.example; docker compose creates alcourses_test.
npm run test:e2e
```

The suite runs `prisma migrate deploy` on the test database first. It refuses
to run when `TEST_DATABASE_URL` is the same database as `DATABASE_URL`. Tests
only **add** rows with unique e-mails and phone numbers, so they never
truncate or reset anything; drop and recreate `alcourses_test` whenever you
want it empty.

### Continuous integration

`.github/workflows/ci.yml` runs on every pull request and on pushes to
`main`: lint, typecheck, unit tests, build, a check that `docs/openapi.json`
matches the code (run `npm run openapi` and commit the result after an API
change), and the end-to-end tests against a PostgreSQL 17 service.
Dependabot (`.github/dependabot.yml`) opens grouped monthly update requests.

---

## 4. Docker

`docker compose up -d` starts the development services only: PostgreSQL 17 on
`5432`, MinIO on `9000` (console on `9001`, `minioadmin`/`minioadmin`), and a
one-off job that creates the bucket. Run the API on the host with
`npm run start:dev`.

The API image:

```bash
docker build -t al-courses-api .
docker run --env-file .env -p 3000:3000 al-courses-api
# or, with the compose services:
docker compose --profile app up -d --build
```

- Multi-stage build on `node:26-alpine`; the runtime image holds production
  dependencies only and runs as the unprivileged `node` user.
- On start it runs `prisma migrate deploy`, then `node dist/main.js`.
- A container `HEALTHCHECK` calls `GET /health`.
- In the compose `app` profile the API reaches MinIO as `http://minio:9000`,
  and `S3_PUBLIC_ENDPOINT=http://localhost:9000` puts the browser-reachable
  host into presigned URLs (downloads, HLS segments, upload parts).

The seed script is a development tool (it needs dev dependencies). Run it from
a checkout with `DATABASE_URL` pointing at the target database. For a new live
database set `SEED_BASICS_ONLY=true`, `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`
(12+ characters): it creates only the admin, syllabus topics and quotes.

---

## 5. Authentication: guide for front-end developers

### 5.1 Tokens

| Token | Lifetime | Where it lives | Used for |
|---|---|---|---|
| **Access token** (JWT) | 15 minutes (`JWT_ACCESS_TTL`) | Memory in the app (not `localStorage`) | `Authorization: Bearer <token>` on every API call |
| **Refresh token** (opaque) | 1 day, or 30 days with "stay logged in" (`rememberMe: true`) | Browser: one `httpOnly` cookie per app, `al_refresh_student` / `al_refresh_tutor` / `al_refresh_admin` (path `/api/v1/auth`); web apps send `X-App: student\|tutor\|backoffice` on `/auth/refresh` and `/auth/logout`. Mobile: response body | `POST /auth/refresh` only |

Every login-type response (`register`, `login`, `accept-invite`, `refresh`)
returns the same body:

```json
{
  "accessToken": "eyJ...",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "sessionId": "7d0c…",
  "refreshTokenExpiresAt": "2026-12-09T08:00:00.000Z",
  "user": { "id": "42", "role": "STUDENT", "accountStatus": "ACTIVE", "...": "..." }
}
```

`sessionId` identifies the device session. `user` is the same object as
`GET /auth/me`.

### 5.2 Browser apps (Student App, Tutor App)

1. **Sign in** with `POST /api/v1/auth/student/login` (`{ identifier, password, rememberMe? }`;
   `identifier` is an email or a Sri Lankan mobile such as `0771234567`) or
   `POST /api/v1/auth/tutor/login` (`{ email, password, rememberMe? }`). Send
   requests with `credentials: 'include'` so the browser stores the cookie.
   Keep `accessToken` in memory.
2. **Call the API** with `Authorization: Bearer <accessToken>`.
3. **On page load**, and **when a call returns `401`**, call
   `POST /api/v1/auth/refresh` with `credentials: 'include'` and no body. The
   browser sends the cookie; you get a new access token and a rotated cookie.
   Retry the failed request once. If refresh itself returns `401`, show the
   login screen.
4. **Log out** with `POST /api/v1/auth/logout` (`credentials: 'include'`). It
   ends this device's session and clears the cookie. `POST /auth/logout-all`
   (with the bearer token) signs out every device.

Rules worth knowing:
- **Run one refresh at a time per tab.** Share a single in-flight refresh
  promise between requests that hit `401` together. Two tabs refreshing at the
  same moment is fine: a token rotated in the last 10 seconds
  (`REFRESH_REUSE_GRACE_SECONDS`) is still accepted.
- **Reuse detection.** Every refresh revokes the presented token. Presenting
  an already-rotated token after the grace window is treated as theft: the
  whole session is revoked (`401 AUTH_REFRESH_TOKEN_REUSED`) and the user must
  log in again.
- **CSRF.** `refresh` and `logout` with the cookie are accepted only from an
  origin in `CORS_ORIGINS` (`403 AUTH_ORIGIN_REJECTED` otherwise). The cookie
  is `SameSite=Strict` by default.
- **One cookie per app.** Each login sets its own cookie (`al_refresh_student`,
  `al_refresh_tutor`, `al_refresh_admin`), so the apps can be signed in side by
  side in one browser. Send `X-App: student`, `tutor` or `backoffice` on
  `refresh` and `logout`; without it the API uses the only cookie present, or
  answers `400 AUTH_APP_REQUIRED` when several are. A session refreshed through
  the wrong app is refused (`401 AUTH_REFRESH_TOKEN_INVALID`).
- In development the apps should run on the origins in `CORS_ORIGINS`
  (`http://localhost:5173` student, `http://localhost:5174` tutor,
  `http://localhost:5175` admin). Use a dev
  proxy or the same host so the cookie is first-party.

### 5.3 Mobile or other non-browser clients

Send the header `X-Client-Type: mobile` on the auth calls. The refresh token
then comes in the response body (`refreshToken`) instead of a cookie. Store it
in secure storage and send it back as `{ "refreshToken": "..." }` to
`POST /auth/refresh` and `POST /auth/logout`, with the same header. Rotation
and reuse rules are the same.

### 5.4 Roles and tutor approval

`user.role` is `STUDENT`, `TUTOR` or `ADMIN`. Each app uses its own login
endpoint, and a student account cannot sign in to the tutor app (or the
reverse).

Tutors are invited by the team. The invite link opens the Tutor App at
`/accept-invite?token=...`, which calls `POST /auth/tutor/accept-invite`
(`{ token, fullName, password }`). A new tutor is `PENDING` (see
`user.tutorStatus`). A pending tutor can build courses but cannot
submit or publish (`403 TUTOR_NOT_APPROVED`) until the team approves them. The
publish checklist (`GET /tutor/courses/:id/readiness`) shows this too.

### 5.5 Password reset

`POST /auth/forgot-password` with `{ identifier }` always answers `200`, so it
does not reveal whether an account exists.
- **Mobile accounts:** a 6-digit code is sent by SMS. The user then sends
  `POST /auth/reset-password` with `{ identifier, code, newPassword }`.
- **Email accounts:** the reset link is `<APP_URL>/reset-password?token=...`.
  The page sends `POST /auth/reset-password` with `{ token, newPassword }`.
  It is sent by email (see section 8).

A reset or a password change signs out the other devices.

### 5.6 Auth errors and limits

| Status | `code` | Meaning |
|---|---|---|
| 401 | `AUTH_INVALID_CREDENTIALS` | Wrong identifier or password (same answer for unknown accounts) |
| 401 | `AUTH_TOKEN_INVALID` / `UNAUTHENTICATED` | Expired, revoked or missing access token: refresh and retry |
| 401 | `AUTH_REFRESH_TOKEN_MISSING` / `_INVALID` / `_REUSED` | Refresh failed: show the login screen |
| 403 | `AUTH_ORIGIN_REJECTED` | Cookie refresh/logout from an origin not in `CORS_ORIGINS` |
| 429 | `AUTH_ACCOUNT_LOCKED` | Too many failed logins (5, then locked for 15 minutes); `details.retryAfterSeconds` |
| 403 | `AUTH_ACCOUNT_SUSPENDED` | The account is suspended |
| 400 | `AUTH_WEAK_PASSWORD` | `details` lists the rules that failed (min. 8 characters, a letter and a digit, not a common password) |
| 429 | `RATE_LIMITED` | Auth routes allow 5 requests/min per IP and account; wait for `Retry-After` seconds |

---

## 6. API conventions

### 6.1 Base URL and versions

All routes are under **`/api/v1`**, except `GET /health`. Routes are grouped
by audience: `/public` (no login), `/student`, `/tutor`, `/backoffice`, `/auth`.

### 6.2 Data formats

- **IDs are strings** (`"42"`): database ids are 64-bit and do not fit a
  JavaScript number. Send them back as strings. Upload sessions use UUIDs.
- Dates are ISO-8601 UTC strings. Calendar days (study streak) use the
  Asia/Colombo date.
- Text is UTF-8 throughout. Sinhala and Tamil are accepted in names, titles
  and search. Quiz text may contain LaTeX (`$...$`).
- **Lists** return `{ "items": [...], "meta": { "page", "pageSize", "total", "totalPages" } }`.
  Query with `?page=1&pageSize=20` (max 100). Short fixed lists (a course's
  quizzes, qualifications) are plain arrays.

### 6.3 Errors

Every error has the same shape:

```json
{
  "statusCode": 409,
  "error": "Conflict",
  "code": "COURSE_NOT_READY",
  "message": "The course is not ready to submit yet. Complete the checklist first.",
  "details": [ { "key": "THUMBNAIL", "passed": false, "message": "Add a course thumbnail." } ],
  "requestId": "6f1c…"
}
```

- Switch on `code`, which is stable. `message` is plain English for the UI to
  translate. `details` carries field errors (`VALIDATION_FAILED`) or
  rule-specific data.
- **404, not 403,** comes back for anything the caller does not own or may not
  see (another tutor's course, a lesson of a course the student is not
  enrolled in, a draft). The app cannot tell "missing" from "not yours" by
  design.
- `requestId` is also in the `X-Request-Id` header. Quote it in bug reports.

### 6.4 Uploads and media

- **Images and PDFs** (thumbnails, photos, question images, lesson PDFs,
  qualification documents): `multipart/form-data` with the file in the field
  **`file`**. Limits come from `UPLOAD_MAX_IMAGE_MB` and
  `UPLOAD_MAX_DOCUMENT_MB`. The type is checked from the file's bytes, not
  its name.
- **Videos** go straight to storage in resumable parts:
  1. `POST /tutor/video-uploads` with `{ fileName, mimeType, sizeBytes, durationSeconds? }`
     returns `uploadId`, `videoId`, `partSizeBytes` and `partCount`.
  2. `POST /tutor/video-uploads/:uploadId/part-urls` with `{ partNumbers: [1, 2, ...] }`
     returns presigned URLs. `PUT` each slice of the file to its URL.
  3. `POST /tutor/video-uploads/:uploadId/complete` with `{}`. Processing
     starts; poll `GET /tutor/videos/:videoId` until it is `READY`.
  4. Attach it: `PUT /tutor/lessons/:lessonId/video` with `{ videoId }`, or
     `PUT /tutor/courses/:courseId/preview-video`.

  After a pause or a lost connection, `GET /tutor/video-uploads/:uploadId`
  lists the parts already received, so the app re-sends only the missing ones.
  `POST .../abort` cancels the upload.
- **Playback:** `GET /student/lessons/:lessonId/playback` (or a preview or
  back-office equivalent) returns a short-lived HLS URL
  (`/api/v1/media/playback/<token>/master.m3u8`) for hls.js or Safari. No
  `Authorization` header is needed; the token in the path is the credential.
- Downloads (PDFs) are short-lived presigned storage URLs. Fetch them shortly
  before use.

### 6.5 Learning rules the apps rely on

- **Progress heartbeat:** while a lesson plays, send
  `PUT /student/lessons/:id/progress` with `{ positionSeconds, watchedSeconds }`
  every 15 to 60 seconds and on pause. When the furthest position passes 90% of
  the video (`LESSON_AUTOCOMPLETE_THRESHOLD`), the lesson completes and the
  response says so (`completionMethod: "AUTO_WATCH"`, `courseCompleted`).
- **Quizzes:** answers autosave (`PUT .../answers/:questionId`). Correct
  answers appear only in `GET /student/attempts/:id/review` after submission.
  Pass mark `>=` the quiz's `passMarkPercent` (default 80).
- **Course completion:** every ready lesson complete **and** every required
  quiz passed. Once complete, a course stays complete.
- **Course status (tutor):** `DRAFT → SUBMITTED → PUBLISHED`, with
  `CHANGES_REQUESTED`, `UNPUBLISHED` and withdraw/reject paths; see
  [DESIGN.md](docs/DESIGN.md). Text edits are allowed on a published course.
  Structural edits (units, lessons, quizzes) need it unpublished, and then
  another review.

---

## 7. Endpoint reference

Generated from the controllers. **Access** shows the role and the permission
from the central role→permission map. **owns X** means the caller must be
the tutor who owns X (otherwise 404). **enrolled** means an active enrolment
in the course containing the resource (otherwise 404). **text edit** and
**structure edit** are the course-state rules for changes (T-PUB-02/05). Paths
use `:param` placeholders. Request and response bodies are in Swagger.

#### Health

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/health` | Public | – | Liveness and database connectivity |

#### Auth

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| POST | `/api/v1/auth/student/register` | Public | S-AUTH-01 | Start a student sign-up; emails a 6-digit code |
| POST | `/api/v1/auth/student/register/resend` | Public | S-AUTH-01 | Email a new sign-up code |
| POST | `/api/v1/auth/student/register/verify` | Public | S-AUTH-01, S-AUTH-06 | Finish the sign-up with the code and sign in |
| POST | `/api/v1/auth/student/google` | Public | S-AUTH-01 | Sign in with Google; creates the student the first time |
| POST | `/api/v1/auth/student/login` | Public | S-AUTH-02, S-AUTH-05 | Student login with email or mobile |
| POST | `/api/v1/auth/tutor/login` | Public | T-AUTH-02 | Tutor login |
| POST | `/api/v1/auth/backoffice/login` | Public | §8.6 | Back-office (team) login |
| POST | `/api/v1/auth/tutor/accept-invite` | Public | T-AUTH-01 | Accept a tutor invitation, set a password and sign in |
| POST | `/api/v1/auth/refresh` | Public | S-AUTH-05 | Rotate the refresh token and get a new access token |
| POST | `/api/v1/auth/logout` | Public (signed-in optional) | S-AUTH-03, T-AUTH-03 | Log out of this device only |
| POST | `/api/v1/auth/logout-all` | Any signed-in user · `account:update:own` | S-AUTH-03, T-AUTH-03 | Log out of every device |
| POST | `/api/v1/auth/forgot-password` | Public | S-AUTH-04, T-AUTH-04 | Request a password reset code (SMS) or link |
| POST | `/api/v1/auth/reset-password` | Public | S-AUTH-04, T-AUTH-04 | Set a new password with a reset link token or SMS code; signs out all devices |
| PATCH | `/api/v1/auth/change-password` | Any signed-in user · `account:update:own` | S-AUTH-07, T-AUTH-05 | Change password; other devices are signed out |
| DELETE | `/api/v1/auth/account` | Student · `account:delete:own` | S-AUTH-08 | Delete my account with all personal data and progress |
| GET | `/api/v1/auth/me` | Any signed-in user · `account:read:own` | S-AUTH-02, T-AUTH-02 | Current user, role and tutor approval status |

#### Public: catalogue

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/public/courses` | Public | S-CAT-01, 02, 03, 04 | Browse, filter, search and sort published courses |
| GET | `/api/v1/public/courses/:courseRef` | Public (signed-in optional) | S-CRS-01..05, S-ENR-03 | Course page: overview, preview video, tutor, outline, rating |
| GET | `/api/v1/public/courses/:courseId/reviews` | Public (signed-in optional) | S-CRS-05 | Reviews of a course, newest first |
| GET | `/api/v1/public/lessons/:lessonId/preview-playback` | Public | T-STR-07 | Watch a free preview lesson without enrolling |
| GET | `/api/v1/public/coming-soon` | Public | S-CAT-05 | "Coming soon" courses and subjects |
| GET | `/api/v1/public/quotes` | Public | S-CAT-06 | Motivational quotes for the home screen or empty states |
| GET | `/api/v1/public/tutors/:tutorId` | Public | T-PRO-04, T-QUA-07 | Public tutor profile with published courses |

#### Public: reference data

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/public/subjects` | Public | S-CAT-02 | Active subjects for the catalogue filter |
| GET | `/api/v1/public/subjects/:subjectId/syllabus` | Public | S-PLY-03, T-STR-05 | National syllabus units and subunits of a subject |
| GET | `/api/v1/public/districts` | Public | S-AUTH-01, S-PRO-02 | Districts for the registration and profile forms |
| GET | `/api/v1/public/schools` | Public | S-AUTH-01, S-PRO-02 | School name suggestions in a district |

#### Student: enrolment

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| POST | `/api/v1/student/courses/:courseId/enrolment` | Student · `enrolment:create` | S-ENR-01..03 | Enrol in a course |
| DELETE | `/api/v1/student/courses/:courseId/enrolment` | Student · `enrolment:delete:own` | S-ENR-04 | Unenrol from a course; progress is kept |

#### Student: dashboard

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/student/continue-learning` | Student · `progress:read:own` | S-CAT-07 | Last course, lesson and resume position |
| GET | `/api/v1/student/courses` | Student · `progress:read:own` | S-DASH-01 | My courses with progress and status |
| GET | `/api/v1/student/courses/:courseId/progress` | Student, enrolled (course) · `progress:read:own` | S-DASH-02, S-DASH-03 | Progress in a course: units, quiz results, completion |
| GET | `/api/v1/student/courses/:courseId/weak-areas` | Student, enrolled (course) · `progress:read:own` | S-DASH-04 | Weak areas from wrong quiz answers, with lessons to revise |
| GET | `/api/v1/student/study-streak` | Student · `progress:read:own` | S-DASH-05 | Study streak and study time |

#### Student: notes

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/student/lessons/:lessonId/notes` | Student, enrolled (lesson) · `note:manage:own` | S-PLY-14 | My notes on a lesson |
| POST | `/api/v1/student/lessons/:lessonId/notes` | Student, enrolled (lesson) · `note:manage:own` | S-PLY-14 | Add a note to a lesson |
| PATCH | `/api/v1/student/notes/:noteId` | Student · `note:manage:own` | S-PLY-14 | Edit one of my notes |
| DELETE | `/api/v1/student/notes/:noteId` | Student · `note:manage:own` | S-PLY-14 | Delete one of my notes |

#### Student: player

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/student/courses/:courseId/outline` | Student, enrolled (course) · `lesson:read:enrolled` | S-PLY-01, S-PLY-09 | Course outline with lesson and quiz status |
| GET | `/api/v1/student/lessons/:lessonId` | Student, enrolled (lesson) · `lesson:read:enrolled` | S-PLY-02, 03, 04, 08, 12, S-PPQ-01..03 | Lesson: syllabus labels, chapters, past-paper questions, attachments, previous/next |
| GET | `/api/v1/student/lessons/:lessonId/playback` | Student, enrolled (lesson) · `lesson:read:enrolled` | S-PLY-06, S-PLY-13 | Signed HLS playback URL with quality variants |
| PUT | `/api/v1/student/lessons/:lessonId/progress` | Student, enrolled (lesson) · `progress:update:own` | S-PLY-07, S-PLY-10 | Progress heartbeat: resume position, auto-complete at the threshold |
| PUT | `/api/v1/student/lessons/:lessonId/completion` | Student, enrolled (lesson) · `progress:update:own` | S-PLY-10 | Mark a lesson as complete |
| DELETE | `/api/v1/student/lessons/:lessonId/completion` | Student, enrolled (lesson) · `progress:update:own` | S-PLY-10, S-PLY-11 | Mark a lesson as not complete |
| POST | `/api/v1/student/lessons/:lessonId/video-questions/:questionId/answer` | Student, enrolled (lesson) | — | Answer a question inside the video; the first answer counts, returns the right answer |

#### Student: quizzes

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/student/quizzes/:quizId` | Student, enrolled (quiz) · `quiz:attempt` | S-QZ-01, S-QZ-11 | Quiz start screen with my results |
| POST | `/api/v1/student/quizzes/:quizId/attempts` | Student, enrolled (quiz) · `quiz:attempt` | S-QZ-02 | Start an attempt, or resume the open one |
| GET | `/api/v1/student/quizzes/:quizId/attempts` | Student, enrolled (quiz) · `quiz:attempt` | S-QZ-11 | My attempts at this quiz, newest first |
| GET | `/api/v1/student/attempts/:attemptId` | Student, enrolled (attempt) · `quiz:attempt` | S-QZ-03, S-QZ-13 | Resume an open attempt |
| PUT | `/api/v1/student/attempts/:attemptId/answers/:questionId` | Student, enrolled (attempt) · `quiz:attempt` | S-QZ-03 | Autosave an answer; null clears it |
| POST | `/api/v1/student/attempts/:attemptId/submit` | Student, enrolled (attempt) · `quiz:attempt` | S-QZ-04..08 | Submit and score |
| GET | `/api/v1/student/attempts/:attemptId/review` | Student, enrolled (attempt) · `quiz:attempt` | S-QZ-10 | Correct answers and explanations after submission |

#### Student: reviews

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/student/courses/:courseId/review` | Student, enrolled (course) · `review:create` | S-RAT-01 | My review of this course, and whether I can write one |
| POST | `/api/v1/student/courses/:courseId/review` | Student, enrolled (course) · `review:create` | S-RAT-01/02 | Rate the course, 1-5 stars with an optional comment |
| PATCH | `/api/v1/student/courses/:courseId/review` | Student, enrolled (course) · `review:update:own` | S-RAT-03 | Edit my review |
| DELETE | `/api/v1/student/courses/:courseId/review` | Student, enrolled (course) · `review:delete:own` | S-RAT-03 | Delete my review |

#### Student: profile

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/student/profile` | Student · `profile:read:own` | S-PRO-01 | My profile |
| PATCH | `/api/v1/student/profile` | Student · `profile:update:own` | S-PRO-02, S-PRO-04 | Edit my profile and app language |
| PUT | `/api/v1/student/profile/photo` | Student · `profile:update:own` | S-PRO-03 | Upload or replace my profile photo |
| DELETE | `/api/v1/student/profile/photo` | Student · `profile:update:own` | S-PRO-03 | Remove my profile photo |

#### Reports & feedback

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| POST | `/api/v1/student/reports` | Student · `report:create` | S-RAT-05 | Report a problem with a lesson or question |
| GET | `/api/v1/student/reports` | Student · `report:create` | S-RAT-05 | My problem reports and their status |
| POST | `/api/v1/student/feedback` | Student · `feedback:create` | S-RAT-06 | Pilot feedback about the app |
| POST | `/api/v1/tutor/feedback` | Tutor · `feedback:create` | S-RAT-06 | Pilot feedback about the tutor app |

#### Tutor: chapters

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/tutor/videos/:videoId/chapters` | Tutor, owns video · `curriculum:manage:own` | T-VID-04, T-VID-05 | Chapters of a video in time order |
| POST | `/api/v1/tutor/videos/:videoId/chapters` | Tutor, owns video (text edit) · `curriculum:manage:own` | T-VID-04, T-VID-05 | Add a chapter mark |
| PATCH | `/api/v1/tutor/chapters/:chapterId` | Tutor, owns chapter (text edit) · `curriculum:manage:own` | T-VID-04, T-VID-05 | Edit a chapter |
| DELETE | `/api/v1/tutor/chapters/:chapterId` | Tutor, owns chapter (text edit) · `curriculum:manage:own` | T-VID-04, T-VID-05 | Delete a chapter; a linked past-paper question stays, unlinked |

#### Tutor: questions in a video

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/v1/tutor/lessons/:lessonId/video-questions` | Tutor, owns lesson | Questions in time order, with results |
| POST | `/api/v1/tutor/lessons/:lessonId/video-questions` | Tutor, owns lesson (text edit) | Add a question at a time of the video |
| POST | `/api/v1/tutor/lessons/:lessonId/video-questions/confirm-times` | Tutor, owns lesson (text edit) | Keep the times after the video was replaced |
| PUT | `/api/v1/tutor/lessons/:lessonId/video-questions/:questionId` | Tutor, owns lesson (text edit) | Save a changed question |
| DELETE | `/api/v1/tutor/lessons/:lessonId/video-questions/:questionId` | Tutor, owns lesson (text edit) | Delete a question with the students' answers |

#### Tutor: courses

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/tutor/courses` | Tutor · `course:read:own` | T-CRS-06 | My courses with status, enrolments and rating |
| POST | `/api/v1/tutor/courses` | Tutor · `course:create` | T-CRS-01 | Create a draft course |
| GET | `/api/v1/tutor/courses/:courseId` | Tutor, owns course · `course:read:own` | T-CRS-02 | A course with everything the editor needs |
| PATCH | `/api/v1/tutor/courses/:courseId` | Tutor, owns course (text edit) · `course:update:own` | T-CRS-02 | Edit course details |
| DELETE | `/api/v1/tutor/courses/:courseId` | Tutor, owns course · `course:delete:own` | T-CRS-03 | Delete a course that was never published |
| POST | `/api/v1/tutor/courses/:courseId/duplicate` | Tutor, owns course · `course:create`, `course:read:own` | T-CRS-07 | Duplicate as a new draft |
| PUT | `/api/v1/tutor/courses/:courseId/thumbnail` | Tutor, owns course (text edit) · `course:update:own` | T-CRS-04 | Upload or replace the thumbnail |
| DELETE | `/api/v1/tutor/courses/:courseId/thumbnail` | Tutor, owns course (text edit) · `course:update:own` | T-CRS-04 | Remove the thumbnail |
| PUT | `/api/v1/tutor/courses/:courseId/question-document` | Tutor, owns course (text edit) · `course:update:own` | T-VID-08 | Upload or replace the series question PDF |
| DELETE | `/api/v1/tutor/courses/:courseId/question-document` | Tutor, owns course (text edit) · `course:update:own` | T-VID-08 | Remove the series question PDF |
| PUT | `/api/v1/tutor/courses/:courseId/preview-video` | Tutor, owns course (text edit) · `course:update:own` | T-CRS-05 | Use an uploaded video as the course preview |
| DELETE | `/api/v1/tutor/courses/:courseId/preview-video` | Tutor, owns course (text edit) · `course:update:own` | T-CRS-05 | Remove and delete the preview video |
| GET | `/api/v1/tutor/courses/:courseId/readiness` | Tutor, owns course · `course:read:own` | T-PUB-01 | Publish checklist |
| POST | `/api/v1/tutor/courses/:courseId/submit` | Tutor, owns course (approved tutor) · `course:submit:own` | T-PUB-02 | Submit for review |
| POST | `/api/v1/tutor/courses/:courseId/withdraw` | Tutor, owns course · `course:submit:own` | T-PUB-02 | Withdraw a submission before the team decides |
| POST | `/api/v1/tutor/courses/:courseId/unpublish` | Tutor, owns course · `course:unpublish:own` | T-PUB-04, T-CRS-03 | Unpublish |
| POST | `/api/v1/tutor/courses/:courseId/republish` | Tutor, owns course (approved tutor) · `course:submit:own` | T-PUB-05 | Publish an unpublished course again |
| GET | `/api/v1/tutor/courses/:courseId/submissions` | Tutor, owns course · `course:read:own` | T-PUB-03 | Submission history with the team's comments |

#### Tutor: curriculum

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| POST | `/api/v1/tutor/lessons/:lessonId/attachments` | Tutor, owns lesson (text edit) · `curriculum:manage:own` | T-VID-07 | Attach a PDF to a lesson |
| PUT | `/api/v1/tutor/lessons/:lessonId/attachments/order` | Tutor, owns lesson (structure edit) · `curriculum:manage:own` | T-VID-07 | Reorder the attachments of a lesson |
| PATCH | `/api/v1/tutor/attachments/:attachmentId` | Tutor, owns attachment (text edit) · `curriculum:manage:own` | T-VID-07 | Rename an attachment or change its kind |
| PUT | `/api/v1/tutor/attachments/:attachmentId/file` | Tutor, owns attachment (text edit) · `curriculum:manage:own` | T-VID-07 | Replace the PDF, keeping name, kind and position |
| DELETE | `/api/v1/tutor/attachments/:attachmentId` | Tutor, owns attachment (structure edit) · `curriculum:manage:own` | T-VID-07 | Delete an attachment |
| GET | `/api/v1/tutor/courses/:courseId/curriculum` | Tutor, owns course · `curriculum:manage:own` | T-STR-01 | Units, subunits and lessons of a course |
| POST | `/api/v1/tutor/courses/:courseId/units` | Tutor, owns course · `curriculum:manage:own` | T-STR-01 | Add a unit |
| PUT | `/api/v1/tutor/courses/:courseId/units/order` | Tutor, owns course · `curriculum:manage:own` | T-STR-04 | Reorder units: every unit id in the new order |
| PATCH | `/api/v1/tutor/units/:unitId` | Tutor, owns course · `curriculum:manage:own` | T-STR-01, T-STR-05 | Rename or retag a unit |
| DELETE | `/api/v1/tutor/units/:unitId` | Tutor, owns course · `curriculum:manage:own` | T-STR-01 | Delete a unit with everything in it |
| POST | `/api/v1/tutor/units/:unitId/subunits` | Tutor, owns course · `curriculum:manage:own` | T-STR-02 | Add a subunit |
| PUT | `/api/v1/tutor/units/:unitId/subunits/order` | Tutor, owns course · `curriculum:manage:own` | T-STR-04 | Reorder the subunits of a unit |
| PATCH | `/api/v1/tutor/subunits/:subunitId` | Tutor, owns course · `curriculum:manage:own` | T-STR-02 | Rename or retag a subunit |
| DELETE | `/api/v1/tutor/subunits/:subunitId` | Tutor, owns course · `curriculum:manage:own` | T-STR-02 | Delete a subunit with its lessons |
| POST | `/api/v1/tutor/subunits/:subunitId/lessons` | Tutor, owns course · `curriculum:manage:own` | T-STR-03 | Add a lesson |
| PUT | `/api/v1/tutor/subunits/:subunitId/lessons/order` | Tutor, owns course · `curriculum:manage:own` | T-STR-04 | Reorder the lessons of a subunit |
| GET | `/api/v1/tutor/lessons/:lessonId` | Tutor, owns course · `curriculum:manage:own` | T-STR-03 | A lesson with its video and attachments |
| PATCH | `/api/v1/tutor/lessons/:lessonId` | Tutor, owns course · `curriculum:manage:own` | T-STR-03, T-STR-06, T-STR-07, T-PPQ-01 | Edit a lesson |
| DELETE | `/api/v1/tutor/lessons/:lessonId` | Tutor, owns course · `curriculum:manage:own` | T-STR-03 | Delete a lesson with its video and attachments |
| PUT | `/api/v1/tutor/lessons/:lessonId/video` | Tutor, owns course · `curriculum:manage:own` | T-VID-01..03 | Attach an uploaded video to the lesson |
| DELETE | `/api/v1/tutor/lessons/:lessonId/video` | Tutor, owns course · `curriculum:manage:own` | T-VID-09 | Remove and delete the lesson video |

#### Tutor: insights

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/tutor/insights/courses` | Tutor · `insights:read:own` | T-INS-02 | Enrolments, completions, rating and open reports of every course |
| GET | `/api/v1/tutor/courses/:courseId/insights` | Tutor, owns course · `insights:read:own` | T-INS-02, T-INS-03 | One course: enrolments, rating, quiz scores and pass rates |
| GET | `/api/v1/tutor/courses/:courseId/insights/lessons` | Tutor, owns course · `insights:read:own` | T-INS-05 | Views and completions per lesson |
| GET | `/api/v1/tutor/courses/:courseId/insights/hardest-questions` | Tutor, owns course · `insights:read:own` | T-INS-04 | Questions with the highest wrong-answer rate |
| GET | `/api/v1/tutor/courses/:courseId/reviews` | Tutor, owns course · `insights:read:own` | T-INS-01 | Reviews of a course with replies, newest first |
| PUT | `/api/v1/tutor/reviews/:reviewId/reply` | Tutor, owns review · `review:reply:own` | T-INS-07 | Reply publicly to a review, or edit the reply |
| DELETE | `/api/v1/tutor/reviews/:reviewId/reply` | Tutor, owns review · `review:reply:own` | T-INS-07 | Remove the reply |
| GET | `/api/v1/tutor/courses/:courseId/reports` | Tutor, owns course · `report:read:own-courses` | T-INS-06 | Problems students reported in a course |

#### Tutor: video uploads

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| POST | `/api/v1/tutor/video-uploads` | Tutor · `media:upload` | T-VID-01 | Start a resumable video upload |
| GET | `/api/v1/tutor/video-uploads/:uploadId` | Tutor, owns upload · `media:upload` | T-VID-03 | Upload state with the parts already received, to resume |
| POST | `/api/v1/tutor/video-uploads/:uploadId/part-urls` | Tutor, owns upload · `media:upload` | T-VID-01 | Presigned URLs for up to 100 parts |
| POST | `/api/v1/tutor/video-uploads/:uploadId/complete` | Tutor, owns upload · `media:upload` | T-VID-02, T-VID-06 | Finish the upload and start processing |
| POST | `/api/v1/tutor/video-uploads/:uploadId/abort` | Tutor, owns upload · `media:upload` | T-VID-01..03 | Cancel the upload; the uploaded parts and the video are deleted |
| GET | `/api/v1/tutor/videos/:videoId` | Tutor, owns video · `media:upload` | T-VID-06, T-VID-09 | Processing status of a video |

#### Tutor: past-paper questions

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/tutor/lessons/:lessonId/past-paper-questions` | Tutor, owns lesson · `curriculum:manage:own` | T-PPQ-01..04 | Past-paper questions of a lesson, in order |
| POST | `/api/v1/tutor/lessons/:lessonId/past-paper-questions` | Tutor, owns lesson (text edit) · `curriculum:manage:own` | T-PPQ-02, T-PPQ-03 | Add a past-paper question |
| PUT | `/api/v1/tutor/lessons/:lessonId/past-paper-questions/order` | Tutor, owns lesson (structure edit) · `curriculum:manage:own` | T-PPQ-04 | Reorder the questions of a lesson |
| PATCH | `/api/v1/tutor/past-paper-questions/:ppqId` | Tutor, owns question (text edit) · `curriculum:manage:own` | T-PPQ-01..04 | Edit a question; null clears text, tag or chapter link |
| DELETE | `/api/v1/tutor/past-paper-questions/:ppqId` | Tutor, owns question (structure edit) · `curriculum:manage:own` | T-PPQ-01..04 | Delete a question |
| PUT | `/api/v1/tutor/past-paper-questions/:ppqId/image` | Tutor, owns question (text edit) · `curriculum:manage:own` | T-PPQ-01..04 | Upload or replace the question image |
| DELETE | `/api/v1/tutor/past-paper-questions/:ppqId/image` | Tutor, owns question (text edit) · `curriculum:manage:own` | T-PPQ-01..04 | Remove the image (the question must have text) |

#### Tutor: qualifications & achievements

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/tutor/qualifications` | Tutor · `qualification:manage:own` | T-QUA-01 | My qualifications in display order |
| POST | `/api/v1/tutor/qualifications` | Tutor · `qualification:manage:own` | T-QUA-02, T-QUA-08 | Add a qualification |
| PUT | `/api/v1/tutor/qualifications/order` | Tutor · `qualification:manage:own` | T-QUA-05 | Reorder: send every qualification id in the new order |
| PATCH | `/api/v1/tutor/qualifications/:qualificationId` | Tutor, owns qualification · `qualification:manage:own` | T-QUA-03, T-QUA-08 | Edit a qualification |
| DELETE | `/api/v1/tutor/qualifications/:qualificationId` | Tutor, owns qualification · `qualification:manage:own` | T-QUA-04 | Delete a qualification and its documents |
| POST | `/api/v1/tutor/qualifications/:qualificationId/documents` | Tutor, owns qualification · `qualification:manage:own` | T-QUA-06 | Upload a private supporting document |
| DELETE | `/api/v1/tutor/qualifications/:qualificationId/documents/:documentId` | Tutor, owns qualification · `qualification:manage:own` | T-QUA-06 | Remove a supporting document |
| GET | `/api/v1/tutor/achievements` | Tutor · `qualification:manage:own` | T-QUA-09 | My achievements |
| POST | `/api/v1/tutor/achievements` | Tutor · `qualification:manage:own` | T-QUA-09 | Add an achievement |
| PUT | `/api/v1/tutor/achievements/order` | Tutor · `qualification:manage:own` | T-QUA-09 | Reorder achievements |
| PATCH | `/api/v1/tutor/achievements/:achievementId` | Tutor, owns achievement · `qualification:manage:own` | T-QUA-09 | Edit an achievement |
| DELETE | `/api/v1/tutor/achievements/:achievementId` | Tutor, owns achievement · `qualification:manage:own` | T-QUA-09 | Delete an achievement |

#### Tutor: quiz builder

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/tutor/courses/:courseId/quizzes` | Tutor, owns course · `quiz:manage:own` | T-QZ-01..07 | All quizzes of a course, including practice quizzes on lessons |
| POST | `/api/v1/tutor/courses/:courseId/quizzes` | Tutor, owns course (structure edit) · `quiz:manage:own` | T-QZ-01, T-QZ-02 | Create a course quiz |
| POST | `/api/v1/tutor/lessons/:lessonId/quizzes` | Tutor, owns lesson (structure edit) · `quiz:manage:own` | T-QZ-10 | Create a practice quiz on a lesson (T-QZ-10); never required |
| GET | `/api/v1/tutor/quizzes/:quizId` | Tutor, owns quiz · `quiz:manage:own` | T-QZ-01..07 | A quiz with its questions and correct answers |
| PATCH | `/api/v1/tutor/quizzes/:quizId` | Tutor, owns quiz (text edit) · `quiz:manage:own` | T-QZ-02, T-QZ-09 | Edit quiz settings |
| DELETE | `/api/v1/tutor/quizzes/:quizId` | Tutor, owns quiz (structure edit) · `quiz:manage:own` | T-QZ-01..07 | Delete a quiz nobody has attempted (else 409 QUIZ_HAS_ATTEMPTS) |
| POST | `/api/v1/tutor/quizzes/:quizId/publish` | Tutor, owns quiz (structure edit) · `quiz:manage:own` | T-QZ-07 | Publish a quiz |
| POST | `/api/v1/tutor/quizzes/:quizId/unpublish` | Tutor, owns quiz (structure edit) · `quiz:manage:own` | T-QZ-01..07 | Back to draft: hidden from students |
| GET | `/api/v1/tutor/quizzes/:quizId/preview` | Tutor, owns quiz · `quiz:manage:own` | T-QZ-06 | Preview as a student, without answers |
| POST | `/api/v1/tutor/quizzes/:quizId/questions` | Tutor, owns quiz (structure edit) · `quiz:manage:own` | T-QZ-03, T-QZ-08 | Add an MCQ: 2-5 options, exactly one correct |
| PUT | `/api/v1/tutor/quizzes/:quizId/questions/order` | Tutor, owns quiz (structure edit) · `quiz:manage:own` | T-QZ-01..07 | Reorder questions: send every question id in the new order |
| POST | `/api/v1/tutor/quizzes/:quizId/questions/import` | Tutor, owns quiz (structure edit) · `quiz:manage:own` | T-QZ-05 | Import questions from CSV |
| PATCH | `/api/v1/tutor/quiz-questions/:questionId` | Tutor, owns question (text edit) · `quiz:manage:own` | T-QZ-03, T-QZ-08 | Edit a question |
| DELETE | `/api/v1/tutor/quiz-questions/:questionId` | Tutor, owns question (structure edit) · `quiz:manage:own` | T-QZ-03 | Delete a question (archived if students answered it) |
| PUT | `/api/v1/tutor/quiz-questions/:questionId/image` | Tutor, owns question (text edit) · `quiz:manage:own` | T-QZ-04 | Upload or replace the question image |
| DELETE | `/api/v1/tutor/quiz-questions/:questionId/image` | Tutor, owns question (text edit) · `quiz:manage:own` | T-QZ-04 | Remove the question image |

#### Tutor: profile

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/tutor/profile` | Tutor · `profile:read:own` | T-PRO-01 | My tutor profile |
| PATCH | `/api/v1/tutor/profile` | Tutor · `profile:update:own` | T-PRO-01..03, T-PRO-05 | Edit my profile, subjects and social links |
| GET | `/api/v1/tutor/profile/public-preview` | Tutor · `profile:read:own` | T-PRO-04 | My public profile as students see it |
| PUT | `/api/v1/tutor/profile/photo` | Tutor · `profile:update:own` | T-PRO-02 | Upload or replace my profile photo |
| DELETE | `/api/v1/tutor/profile/photo` | Tutor · `profile:update:own` | T-PRO-02 | Remove my profile photo |

#### Media playback

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/media/playback/:token/{path}` | Public (playback token in the path) | S-PLY-06, S-PLY-13, S-CRS-02 | HLS playlist with signed segment URLs |

#### Media: processing webhook

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| POST | `/api/v1/media/video-webhook` | Public (HMAC-signed by the video provider) | T-VID-06 | Transcoding status callback |

#### Back office: tutors

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| POST | `/api/v1/backoffice/tutor-invites` | Admin · `tutor:invite` | T-AUTH-01 | Invite a tutor |
| GET | `/api/v1/backoffice/tutors` | Admin · `tutor:approve` | T-AUTH-06, §8.6 | Tutors, filterable by approval status (PENDING: oldest first) |
| GET | `/api/v1/backoffice/tutors/:tutorId` | Admin · `tutor:approve` | T-AUTH-06, §8.6 | A tutor with contact details, qualifications (with documents) and courses |
| POST | `/api/v1/backoffice/tutors/:tutorId/approve` | Admin · `tutor:approve` | T-AUTH-06 | Approve (or reinstate) a tutor |
| POST | `/api/v1/backoffice/tutors/:tutorId/suspend` | Admin · `tutor:suspend` | T-AUTH-06, §8.6 | Suspend a tutor |
| PUT | `/api/v1/backoffice/qualifications/:qualificationId/verification` | Admin · `qualification:verify` | T-QUA-07 | Verify or reject a qualification |

#### Back office: courses

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/backoffice/course-submissions` | Admin · `course:review` | T-PUB-03, §8.6 | Courses waiting for review, oldest first |
| GET | `/api/v1/backoffice/courses/:courseId` | Admin · `course:review` | T-PUB-03, §8.6 | A course with its tutor, checklist, curriculum and submission history |
| GET | `/api/v1/backoffice/lessons/:lessonId/video-questions` | Admin · `course:review` | — | Questions inside a lesson's video |
| POST | `/api/v1/backoffice/courses/:courseId/decision` | Admin · `course:review`, `course:publish` | T-PUB-03 | Approve and publish, request changes, or reject |
| GET | `/api/v1/backoffice/videos/:videoId/playback` | Admin · `course:review` | T-PUB-03, §8.6 | Watch a processed video while reviewing a course |

#### Back office: moderation

| Method | Path | Access · permission | Spec ID | Purpose |
|---|---|---|---|---|
| GET | `/api/v1/backoffice/reviews` | Admin · `review:moderate` | §8.6 | Reviews, newest first; filter by hidden or course |
| POST | `/api/v1/backoffice/reviews/:reviewId/hide` | Admin · `review:moderate` | §8.6 | Hide a review from everyone; the rating summary is recomputed |
| POST | `/api/v1/backoffice/reviews/:reviewId/unhide` | Admin · `review:moderate` | §8.6 | Show a hidden review again |
| GET | `/api/v1/backoffice/reports` | Admin · `report:manage` | S-RAT-05, T-INS-06, §8.6 | Problem reports from students with their course, newest first |
| PATCH | `/api/v1/backoffice/reports/:reportId` | Admin · `report:manage` | S-RAT-05, T-INS-06, §8.6 | Change the status of a report |
| GET | `/api/v1/backoffice/feedback` | Admin · `report:manage` | S-RAT-06 | Pilot feedback (S-RAT-06), newest first; sender shown by role only |
| GET | `/api/v1/backoffice/coming-soon` | Admin · `content:manage` | S-CAT-05 | "Coming soon" items in display order, hidden ones included |
| POST | `/api/v1/backoffice/coming-soon` | Admin · `content:manage` | S-CAT-05 | Add a "Coming soon" item (goes last) |
| PUT | `/api/v1/backoffice/coming-soon/order` | Admin · `content:manage` | S-CAT-05 | Reorder "Coming soon" items (every id, new order) |
| PATCH | `/api/v1/backoffice/coming-soon/:itemId` | Admin · `content:manage` | S-CAT-05 | Edit, show or hide a "Coming soon" item |
| DELETE | `/api/v1/backoffice/coming-soon/:itemId` | Admin · `content:manage` | S-CAT-05 | Delete a "Coming soon" item |
| GET | `/api/v1/backoffice/quotes` | Admin · `content:manage` | S-CAT-06 | Motivational quotes in display order, hidden ones included |
| POST | `/api/v1/backoffice/quotes` | Admin · `content:manage` | S-CAT-06 | Add a motivational quote (goes last) |
| PUT | `/api/v1/backoffice/quotes/order` | Admin · `content:manage` | S-CAT-06 | Reorder motivational quotes (every id, new order) |
| PATCH | `/api/v1/backoffice/quotes/:quoteId` | Admin · `content:manage` | S-CAT-06 | Edit, show or hide a motivational quote |
| DELETE | `/api/v1/backoffice/quotes/:quoteId` | Admin · `content:manage` | S-CAT-06 | Delete a motivational quote |

#### Pricing, orders and earnings

Tutors set the list price of their courses (LKR; 0 or no price = free). The
team runs time-boxed **sales** on a course and creates **promo codes**
(platform-wide or for one tutor; all courses or selected ones). A sale comes
off the list price first, then the promo code comes off what is left; a
fixed-amount promo applies to each eligible course. Students enrol in free
courses as before; a paid course needs an order (`POST /student/enrolment`
answers 409 `COURSE_REQUIRES_PURCHASE`, except for students re-enrolling).
No payment gateway is connected yet: the team confirms a bank transfer or
other payment in the back office, which marks the order paid and enrols the
student. Tutor earnings count paid orders, after discounts; a fully refunded
order drops out and removes the student's access.

| Method | Path | Access · permission | Purpose |
|---|---|---|---|
| GET | `/api/v1/public/courses/:courseId/pricing` | Public | Price of a published course with the running sale |
| GET | `/api/v1/tutor/courses/:courseId/pricing` | Tutor (own) · `course:read:own` | Current price, sales, price history |
| PUT | `/api/v1/tutor/courses/:courseId/price` | Tutor (own) · `course:price:own` | Set the list price from now on (any course status) |
| GET | `/api/v1/tutor/earnings?year=` | Tutor · `earnings:read:own` | This/last month, this/last year, all time, 12-month chart, per-course income and sales |
| POST | `/api/v1/student/orders/quote` | Student · `order:create` | Price courses with sales and a promo code (nothing saved) |
| POST | `/api/v1/student/orders` | Student · `order:create` | Place an order (pending 30 min; a zero total is paid at once) |
| GET | `/api/v1/student/orders` | Student · `order:read:own` | My orders |
| GET | `/api/v1/student/orders/:orderId` | Student · `order:read:own` | One of my orders |
| POST | `/api/v1/student/orders/:orderId/cancel` | Student · `order:create` | Cancel an unpaid order |
| GET, POST | `/api/v1/backoffice/courses/:courseId/discounts` | Admin · `pricing:manage` | Sales of a course; start a sale (no overlapping periods) |
| PATCH, DELETE | `/api/v1/backoffice/discounts/:discountId` | Admin · `pricing:manage` | Change or remove a sale (a used sale is ended instead) |
| GET, POST | `/api/v1/backoffice/promo-codes` | Admin · `pricing:manage` | List or create promo codes |
| GET, PATCH, DELETE | `/api/v1/backoffice/promo-codes/:promoCodeId` | Admin · `pricing:manage` | Read, change/deactivate, or delete an unused code |
| GET | `/api/v1/backoffice/orders` | Admin · `order:manage` | Orders, filterable by status |
| GET | `/api/v1/backoffice/orders/:orderId` | Admin · `order:manage` | An order with payments and refunds |
| POST | `/api/v1/backoffice/orders/:orderId/payments` | Admin · `order:manage` | Record a received payment: order paid, student enrolled |
| POST | `/api/v1/backoffice/payments/:paymentId/refunds` | Admin · `order:manage` | Refund all or part of a payment |

---

## 8. Email and Google sign-in

- **Student sign-up by email:** `POST /auth/student/register` emails a 6-digit
  code and answers with a `signupToken`; `POST /auth/student/register/verify`
  with the token and the code creates the account and signs in. Until then the
  details wait in `signups` (removed after a day). A code lasts 10 minutes and
  5 tries; a new one (`/register/resend`) can be asked for after a minute, and
  one address gets at most 5 emails an hour.
- **Continue with Google:** `POST /auth/student/google` takes the ID token of
  Google's button, checked against `GOOGLE_CLIENT_ID`. It signs in the account
  with that Google id, joins a student account with the same email, or creates
  one. Joining an account whose email was never proven ends its old password.
  Without `GOOGLE_CLIENT_ID` it answers `503`.
- **Sending:** `MAIL_PROVIDER=resend` with `RESEND_API_KEY` and `MAIL_FROM` (its
  domain verified at Resend). `console` logs the message in development and
  sends nothing in production, where sign-up then answers `503 EMAIL_NOT_SENT`.
  Another provider goes into `src/modules/mail/mail.service.ts`.
- Tutor invites are emailed (`POST /backoffice/tutor-invites`). When the email fails, `emailSent` is false and the team sends the returned link by hand.
- **SMS:** `SMS_PROVIDER=console` logs the message (the code only outside
  production). Bind a real gateway (Dialog, Mobitel, Notify.lk, Twilio…) to
  `SmsService` in `AuthModule` before launch.

---

## 9. Package versions

Exact versions are pinned in `package.json`. The brief named a version for
each package and asked to use a newer **stable** major where one exists.

| Area | Brief | Used | Note |
|---|---|---|---|
| Runtime | Node 26 | Node 26 (`node:26-alpine`) | |
| Framework | NestJS 12.x | 12.6 | |
| Language | TypeScript 6.x | 6.0 | `strict`, no `any` |
| ORM | Prisma 7.x | 7.10 (`prisma-client` generator, `@prisma/adapter-pg`) | **Pinned to 7.** Prisma 8 is a release candidate, so it was not used. |
| API docs | `@nestjs/swagger` latest 11.x | **12.1** | **Newer major:** 12.x is the stable line for NestJS 12. |
| Testing | Jest, or Vitest if the Nest 12 CLI defaults to it | **Vitest 5.1** + supertest 7 | SWC (`unplugin-swc`) compiles decorators for the tests. |
| Database | PostgreSQL 17+ | 17 (`postgres:17-alpine`) | |
| Auth | `@nestjs/jwt`, `@nestjs/passport`, `passport-jwt` | 12.0 / 12.0 / 4.0 | `passport-local` (optional) is not used: the login handlers verify the password themselves. |
| Hashing | argon2 (argon2id) | 0.45 | |
| Other | config, throttler, terminus, schedule, helmet, cookie-parser, class-validator, AWS SDK v3 | see `package.json` | Latest stable at the time of writing. |
| Object storage (dev) | MinIO | `pgsty/minio` | The official MinIO images are no longer published, so compose uses this maintained community build of the open-source server. Any S3-compatible service works (`S3_ENDPOINT`). |

No beta, RC or `next`-tagged versions are used.

---

## 10. Known limitations

- **Seeded videos have no media files** (section 2).
- **Rate limits and lockout state** are kept in memory per instance. With
  several API instances, back the throttler with a shared store such as Redis.
- **Video processing:** `VIDEO_PROCESSING_PROVIDER=local` is a development
  stub. It marks uploads `READY` without transcoding, and production refuses
  to start with it. `ffmpeg` transcodes in the API process (360p/720p/1080p
  HLS and a thumbnail, one video at a time; needs ffmpeg installed). It suits
  one server in the first phase. A video whose encode is cut off by a restart
  stays `PROCESSING` and must be uploaded again. Or use `webhook` with a real pipeline (Mux, Cloudflare
  Stream, AWS MediaConvert) that calls `POST /api/v1/media/video-webhook`
  (HMAC-signed with `VIDEO_WEBHOOK_SECRET`).
- **Mux (`VIDEO_PROCESSING_PROVIDER=mux`):** the tutor uploads to our storage
  as before; Mux downloads the source through a 24-hour signed URL, encodes
  and streams it. The API checks Mux every 20 seconds and marks the video
  `READY` or `FAILED` (no Mux webhook to set up). Players get a
  `stream.mux.com` link instead of our own playlist; both apps already play it.
  Set `MUX_TOKEN_ID` and `MUX_TOKEN_SECRET` (Mux → Settings → Access Tokens,
  Mux Video read + write). With `MUX_SIGNING_KEY_ID` and
  `MUX_SIGNING_KEY_PRIVATE` (Mux → Settings → Signing Keys) new videos are
  signed and each link expires like ours; without them links are public, so
  use that only for testing. Mux must be able to reach the storage URL, so a
  local MinIO does not work: test on the server. Deleting a video deletes its
  Mux asset. Videos uploaded before switching keep playing from our storage.
  To move to another Mux account, change the four values; videos made in the
  old account stop playing there once it is closed, so upload them again.
- **Direct upload to Mux (`MUX_DIRECT_UPLOAD=true`, needs the Mux token):**
  the tutor's browser sends the file straight to Mux, so nothing is stored
  twice and it also works on a laptop with a local MinIO. Off by default, and
  the standard upload keeps working either way, so switching it off is a safe
  rollback. The tutor app:
  1. `GET /tutor/video-uploads/options`: `method` is `storage` (use
     `POST /tutor/video-uploads` as before) or `mux`.
  2. For `mux`: `POST /tutor/video-uploads/direct` with the same body
     (`fileName`, `mimeType`, `sizeBytes`, `durationSeconds?`); it returns
     `videoId`, `uploadUrl` and `expiresAt`.
  3. `PUT` the file to `uploadUrl` (no auth header; only the
     `TUTOR_APP_URL` origin is allowed). For large files send it in chunks
     with `@mux/upchunk`, which shows progress and resumes.
  4. `POST /tutor/video-uploads/direct/{videoId}/complete` (repeat every
     few seconds while it answers `UPLOADING`): the API asks Mux at once and
     the video becomes `PROCESSING`. Attach it then; poll
     `GET /tutor/videos/{videoId}` until `READY`. To cancel before Mux has
     the file: `POST /tutor/video-uploads/direct/{videoId}/abort`.
  An upload that never arrives is dropped when its link expires
  (`UPLOAD_SESSION_TTL_HOURS`, at most 7 days). Mux keys keep the 20-second
  check running even with both switches off, so videos already with Mux
  finish.
- **`pg` driver warning:** some services run independent queries in parallel
  inside a transaction (`Promise.all`). `pg` 8 queues these on the
  transaction's connection, which is correct but logs a deprecation warning
  that pg 9 will remove the queueing. Before upgrading `pg` to 9, run those
  queries sequentially.
