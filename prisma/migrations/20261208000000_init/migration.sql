-- =============================================================================
-- A/L Self-Study Course Marketplace (pilot): PostgreSQL 17 DDL
--
-- Faithful translation of the project's DBML design (dbdiagram.io, 2026-12-08).
-- This file is the single source of truth for the original data model and is
-- applied unchanged as the baseline Prisma migration (prisma/migrations/
-- 20261208000000_init). Additions required by the backend live ONLY in
-- prisma/migrations/20261208000100_auth_and_gaps and are never merged here.
--
-- Translation notes (DBML cannot express these, so the intent is applied):
--   * `increment` columns use SMALLSERIAL / SERIAL / BIGSERIAL.
--   * Four DBML unique indexes are partial by intent (their names say so):
--       auth_tokens_one_live            WHERE consumed_at IS NULL
--       course_submissions_one_pending  WHERE decision IS NULL
--       quiz_options_one_correct        WHERE is_correct
--       quiz_attempts_one_open          WHERE submitted_at IS NULL
--     Taken literally they would allow only one token per purpose ever, one
--     submission per course ever, one option per question and one attempt
--     per quiz, which contradicts the spec.
--   * courses_title_trgm_idx uses the pg_trgm operator class gin_trgm_ops.
--   * Refs without an explicit action use ON DELETE NO ACTION; every FK uses
--     ON UPDATE NO ACTION (PostgreSQL default, made explicit for Prisma).
--   * Constraint and index names follow Prisma's conventions where DBML gives
--     no name, so `prisma migrate diff` reports no drift.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- -----------------------------------------------------------------------------
-- Enums
-- -----------------------------------------------------------------------------
CREATE TYPE user_role AS ENUM ('student', 'tutor');
CREATE TYPE account_status AS ENUM ('invited', 'active', 'suspended');
CREATE TYPE ui_language AS ENUM ('si', 'en');
CREATE TYPE medium_type AS ENUM ('sinhala', 'english', 'tamil');
CREATE TYPE al_stream AS ENUM ('physical_science', 'biological_science', 'commerce', 'arts', 'technology');
CREATE TYPE token_purpose AS ENUM ('password_reset', 'email_verification', 'phone_verification', 'tutor_invite');
CREATE TYPE tutor_approval_status AS ENUM ('pending', 'approved', 'suspended');
CREATE TYPE qualification_type AS ENUM ('degree', 'diploma', 'certificate', 'other');
CREATE TYPE verification_status AS ENUM ('unverified', 'pending', 'verified', 'rejected');
CREATE TYPE social_platform AS ENUM ('website', 'facebook', 'youtube', 'linkedin', 'other');
CREATE TYPE video_status AS ENUM ('uploading', 'processing', 'ready', 'failed');
CREATE TYPE video_quality AS ENUM ('360p', '720p', '1080p');
CREATE TYPE course_status AS ENUM ('draft', 'submitted', 'changes_requested', 'published', 'unpublished');
CREATE TYPE review_decision AS ENUM ('approved', 'changes_requested', 'rejected');
CREATE TYPE ppq_display_mode AS ENUM ('on_screen', 'document', 'both');
CREATE TYPE lesson_visibility AS ENUM ('draft', 'ready');
CREATE TYPE attachment_kind AS ENUM ('question_document', 'notes', 'formula_sheet', 'other');
CREATE TYPE quiz_status AS ENUM ('draft', 'published');
CREATE TYPE enrolment_status AS ENUM ('active', 'unenrolled');
CREATE TYPE completion_method AS ENUM ('manual', 'auto_watch');
CREATE TYPE report_category AS ENUM ('wrong_answer', 'video_issue', 'content_error', 'other');
CREATE TYPE report_status AS ENUM ('open', 'in_review', 'resolved', 'dismissed');
CREATE TYPE notification_kind AS ENUM ('course_approved', 'course_changes_requested', 'course_rejected', 'new_review', 'review_reply');
CREATE TYPE content_placement AS ENUM ('home', 'empty_state', 'both');

-- -----------------------------------------------------------------------------
-- Reference data
-- -----------------------------------------------------------------------------
CREATE TABLE subjects (
  subject_id SMALLSERIAL NOT NULL,
  code       VARCHAR(20)  NOT NULL,
  name_si    VARCHAR(100) NOT NULL,
  name_en    VARCHAR(100) NOT NULL,
  stream     al_stream    NOT NULL,
  is_active  BOOLEAN      NOT NULL DEFAULT true,
  CONSTRAINT subjects_pkey PRIMARY KEY (subject_id)
);
CREATE UNIQUE INDEX subjects_code_key ON subjects (code);
CREATE UNIQUE INDEX subjects_name_en_key ON subjects (name_en);

CREATE TABLE districts (
  district_id SMALLSERIAL NOT NULL,
  name_en     VARCHAR(50) NOT NULL,
  name_si     VARCHAR(50) NOT NULL,
  CONSTRAINT districts_pkey PRIMARY KEY (district_id)
);
CREATE UNIQUE INDEX districts_name_en_key ON districts (name_en);
CREATE UNIQUE INDEX districts_name_si_key ON districts (name_si);

CREATE TABLE schools (
  school_id   SERIAL       NOT NULL,
  name        VARCHAR(200) NOT NULL,
  district_id SMALLINT     NOT NULL,
  CONSTRAINT schools_pkey PRIMARY KEY (school_id)
);
CREATE UNIQUE INDEX schools_name_district_id_key ON schools (name, district_id);

CREATE TABLE syllabus_units (
  syllabus_unit_id SERIAL       NOT NULL,
  subject_id       SMALLINT     NOT NULL,
  unit_number      SMALLINT     NOT NULL,
  title_si         VARCHAR(200) NOT NULL,
  title_en         VARCHAR(200),
  CONSTRAINT syllabus_units_pkey PRIMARY KEY (syllabus_unit_id),
  CONSTRAINT syllabus_units_unit_number_check CHECK (unit_number > 0)
);
CREATE UNIQUE INDEX syllabus_units_subject_id_unit_number_key ON syllabus_units (subject_id, unit_number);

CREATE TABLE syllabus_subunits (
  syllabus_subunit_id SERIAL       NOT NULL,
  syllabus_unit_id    INTEGER      NOT NULL,
  code                VARCHAR(20)  NOT NULL,
  title_si            VARCHAR(200) NOT NULL,
  title_en            VARCHAR(200),
  CONSTRAINT syllabus_subunits_pkey PRIMARY KEY (syllabus_subunit_id)
);
CREATE UNIQUE INDEX syllabus_subunits_syllabus_unit_id_code_key ON syllabus_subunits (syllabus_unit_id, code);

-- -----------------------------------------------------------------------------
-- Accounts and authentication
-- -----------------------------------------------------------------------------
CREATE TABLE users (
  user_id            BIGSERIAL      NOT NULL,
  role               user_role      NOT NULL,
  email              CITEXT,
  phone              VARCHAR(15),
  password_hash      TEXT,
  account_status     account_status NOT NULL DEFAULT 'active',
  preferred_language ui_language    NOT NULL DEFAULT 'si',
  email_verified_at  TIMESTAMPTZ(6),
  phone_verified_at  TIMESTAMPTZ(6),
  last_login_at      TIMESTAMPTZ(6),
  created_at         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT users_pkey PRIMARY KEY (user_id),
  CONSTRAINT users_phone_check CHECK (phone ~ '^\+947[0-9]{8}$'),
  CONSTRAINT users_has_login_id CHECK (email IS NOT NULL OR phone IS NOT NULL),
  CONSTRAINT tutor_needs_email CHECK (role <> 'tutor' OR email IS NOT NULL),
  CONSTRAINT password_unless_invited CHECK (password_hash IS NOT NULL OR account_status = 'invited'),
  CONSTRAINT email_format CHECK (email IS NULL OR email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
CREATE UNIQUE INDEX users_email_key ON users (email);
CREATE UNIQUE INDEX users_phone_key ON users (phone);
CREATE UNIQUE INDEX users_user_id_role_key ON users (user_id, role);

CREATE TABLE user_sessions (
  session_id   UUID           NOT NULL DEFAULT gen_random_uuid(),
  user_id      BIGINT         NOT NULL,
  token_hash   BYTEA          NOT NULL,
  user_agent   TEXT,
  ip_address   INET,
  created_at   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ(6) NOT NULL,
  revoked_at   TIMESTAMPTZ(6),
  CONSTRAINT user_sessions_pkey PRIMARY KEY (session_id),
  CONSTRAINT user_sessions_check CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX user_sessions_token_hash_key ON user_sessions (token_hash);
CREATE INDEX user_sessions_user_id_idx ON user_sessions (user_id);

CREATE TABLE auth_tokens (
  token_id    BIGSERIAL      NOT NULL,
  user_id     BIGINT         NOT NULL,
  purpose     token_purpose  NOT NULL,
  token_hash  BYTEA          NOT NULL,
  expires_at  TIMESTAMPTZ(6) NOT NULL,
  consumed_at TIMESTAMPTZ(6),
  created_at  TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT auth_tokens_pkey PRIMARY KEY (token_id),
  CONSTRAINT auth_tokens_check CHECK (expires_at > created_at)
);
CREATE UNIQUE INDEX auth_tokens_token_hash_key ON auth_tokens (token_hash);
CREATE UNIQUE INDEX auth_tokens_one_live ON auth_tokens (user_id, purpose) WHERE consumed_at IS NULL;

-- -----------------------------------------------------------------------------
-- Media
-- -----------------------------------------------------------------------------
CREATE TABLE media_files (
  file_id           BIGSERIAL      NOT NULL,
  uploaded_by       BIGINT,
  storage_key       TEXT           NOT NULL,
  original_filename VARCHAR(255)   NOT NULL,
  mime_type         VARCHAR(100)   NOT NULL,
  size_bytes        BIGINT         NOT NULL,
  created_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT media_files_pkey PRIMARY KEY (file_id),
  CONSTRAINT media_files_size_bytes_check CHECK (size_bytes > 0)
);
CREATE UNIQUE INDEX media_files_storage_key_key ON media_files (storage_key);

CREATE TABLE videos (
  video_id          BIGSERIAL      NOT NULL,
  uploaded_by       BIGINT,
  source_file_id    BIGINT,
  status            video_status   NOT NULL DEFAULT 'uploading',
  failure_reason    TEXT,
  duration_seconds  INTEGER,
  hls_manifest_key  TEXT,
  thumbnail_file_id BIGINT,
  created_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT videos_pkey PRIMARY KEY (video_id),
  CONSTRAINT videos_duration_seconds_check CHECK (duration_seconds > 0),
  CONSTRAINT ready_video_is_playable CHECK (status <> 'ready' OR (hls_manifest_key IS NOT NULL AND duration_seconds IS NOT NULL)),
  CONSTRAINT failed_video_has_reason CHECK (status <> 'failed' OR failure_reason IS NOT NULL)
);
CREATE UNIQUE INDEX videos_hls_manifest_key_key ON videos (hls_manifest_key);

CREATE TABLE video_renditions (
  video_id     BIGINT        NOT NULL,
  quality      video_quality NOT NULL,
  bitrate_kbps INTEGER       NOT NULL,
  playlist_key TEXT          NOT NULL,
  CONSTRAINT video_renditions_pkey PRIMARY KEY (video_id, quality),
  CONSTRAINT video_renditions_bitrate_kbps_check CHECK (bitrate_kbps > 0)
);
CREATE UNIQUE INDEX video_renditions_playlist_key_key ON video_renditions (playlist_key);

-- -----------------------------------------------------------------------------
-- Profiles
-- -----------------------------------------------------------------------------
CREATE TABLE student_profiles (
  student_id    BIGINT         NOT NULL,
  role          user_role      NOT NULL DEFAULT 'student',
  full_name     VARCHAR(120)   NOT NULL,
  school_id     INTEGER,
  district_id   SMALLINT,
  al_year       SMALLINT,
  medium        medium_type    NOT NULL DEFAULT 'sinhala',
  stream        al_stream      NOT NULL DEFAULT 'physical_science',
  photo_file_id BIGINT,
  created_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT student_profiles_pkey PRIMARY KEY (student_id),
  CONSTRAINT student_profiles_role_check CHECK (role = 'student'),
  CONSTRAINT student_profiles_al_year_check CHECK (al_year BETWEEN 2020 AND 2100)
);

CREATE TABLE tutor_profiles (
  tutor_id                  BIGINT                NOT NULL,
  role                      user_role             NOT NULL DEFAULT 'tutor',
  full_name                 VARCHAR(120)          NOT NULL,
  display_name              VARCHAR(80)           NOT NULL,
  bio                       VARCHAR(1500),
  teaching_experience_years SMALLINT,
  teaching_experience       TEXT,
  contact_email             CITEXT,
  photo_file_id             BIGINT,
  approval_status           tutor_approval_status NOT NULL DEFAULT 'pending',
  approved_at               TIMESTAMPTZ(6),
  created_at                TIMESTAMPTZ(6)        NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ(6)        NOT NULL DEFAULT now(),
  CONSTRAINT tutor_profiles_pkey PRIMARY KEY (tutor_id),
  CONSTRAINT tutor_profiles_role_check CHECK (role = 'tutor'),
  CONSTRAINT tutor_profiles_teaching_experience_years_check CHECK (teaching_experience_years BETWEEN 0 AND 70),
  CONSTRAINT tutor_profiles_check CHECK (approval_status <> 'approved' OR approved_at IS NOT NULL)
);

CREATE TABLE tutor_subjects (
  tutor_id   BIGINT   NOT NULL,
  subject_id SMALLINT NOT NULL,
  CONSTRAINT tutor_subjects_pkey PRIMARY KEY (tutor_id, subject_id)
);

CREATE TABLE tutor_social_links (
  tutor_id BIGINT          NOT NULL,
  platform social_platform NOT NULL,
  url      VARCHAR(500)    NOT NULL,
  CONSTRAINT tutor_social_links_pkey PRIMARY KEY (tutor_id, platform),
  CONSTRAINT tutor_social_links_url_check CHECK (url ~ '^https?://')
);

CREATE TABLE tutor_qualifications (
  qualification_id      BIGSERIAL           NOT NULL,
  tutor_id              BIGINT              NOT NULL,
  qualification_type    qualification_type  NOT NULL,
  title                 VARCHAR(200)        NOT NULL,
  institution           VARCHAR(200)        NOT NULL,
  field_of_study        VARCHAR(200),
  start_year            SMALLINT            NOT NULL,
  end_year              SMALLINT,
  is_currently_studying BOOLEAN             NOT NULL DEFAULT false,
  description           VARCHAR(1000),
  sort_order            INTEGER             NOT NULL,
  verification_status   verification_status NOT NULL DEFAULT 'unverified',
  verified_at           TIMESTAMPTZ(6),
  created_at            TIMESTAMPTZ(6)      NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ(6)      NOT NULL DEFAULT now(),
  CONSTRAINT tutor_qualifications_pkey PRIMARY KEY (qualification_id),
  CONSTRAINT tutor_qualifications_start_year_check CHECK (start_year BETWEEN 1950 AND 2100),
  CONSTRAINT tutor_qualifications_end_year_check CHECK (end_year BETWEEN 1950 AND 2100),
  CONSTRAINT end_not_before_start CHECK (end_year IS NULL OR end_year >= start_year),
  CONSTRAINT end_or_current CHECK (is_currently_studying = (end_year IS NULL)),
  CONSTRAINT verified_has_date CHECK (verification_status <> 'verified' OR verified_at IS NOT NULL)
);
CREATE UNIQUE INDEX qual_order_unique ON tutor_qualifications (tutor_id, sort_order);

CREATE TABLE qualification_documents (
  document_id      BIGSERIAL      NOT NULL,
  qualification_id BIGINT         NOT NULL,
  file_id          BIGINT         NOT NULL,
  uploaded_at      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT qualification_documents_pkey PRIMARY KEY (document_id)
);
CREATE UNIQUE INDEX qualification_documents_file_id_key ON qualification_documents (file_id);

CREATE TABLE tutor_achievements (
  achievement_id BIGSERIAL     NOT NULL,
  tutor_id       BIGINT        NOT NULL,
  title          VARCHAR(200)  NOT NULL,
  description    VARCHAR(1000),
  achieved_year  SMALLINT,
  sort_order     INTEGER       NOT NULL,
  CONSTRAINT tutor_achievements_pkey PRIMARY KEY (achievement_id),
  CONSTRAINT tutor_achievements_achieved_year_check CHECK (achieved_year BETWEEN 1950 AND 2100)
);
CREATE UNIQUE INDEX achievement_order_unique ON tutor_achievements (tutor_id, sort_order);

-- -----------------------------------------------------------------------------
-- Courses and catalogue
-- -----------------------------------------------------------------------------
CREATE TABLE courses (
  course_id                 BIGSERIAL        NOT NULL,
  tutor_id                  BIGINT           NOT NULL,
  subject_id                SMALLINT         NOT NULL,
  title                     VARCHAR(150)     NOT NULL,
  slug                      VARCHAR(160)     NOT NULL,
  short_description         VARCHAR(300),
  full_description          TEXT,
  target_exam_year          SMALLINT,
  target_stream             al_stream        NOT NULL DEFAULT 'physical_science',
  medium                    medium_type      NOT NULL DEFAULT 'sinhala',
  thumbnail_file_id         BIGINT,
  preview_video_id          BIGINT,
  question_document_file_id BIGINT,
  ppq_display_mode          ppq_display_mode NOT NULL DEFAULT 'both',
  status                    course_status    NOT NULL DEFAULT 'draft',
  published_at              TIMESTAMPTZ(6),
  created_at                TIMESTAMPTZ(6)   NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ(6)   NOT NULL DEFAULT now(),
  search_vector             TSVECTOR,
  CONSTRAINT courses_pkey PRIMARY KEY (course_id),
  CONSTRAINT courses_slug_check CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT courses_target_exam_year_check CHECK (target_exam_year BETWEEN 2020 AND 2100),
  CONSTRAINT courses_check CHECK (status <> 'published' OR published_at IS NOT NULL)
);
CREATE UNIQUE INDEX courses_slug_key ON courses (slug);
CREATE UNIQUE INDEX courses_preview_video_id_key ON courses (preview_video_id);
CREATE INDEX courses_tutor_idx ON courses (tutor_id);
CREATE INDEX courses_catalogue_idx ON courses (subject_id, published_at DESC);
CREATE INDEX courses_search_idx ON courses USING gin (search_vector);
CREATE INDEX courses_title_trgm_idx ON courses USING gin (title gin_trgm_ops);

CREATE TABLE course_learning_outcomes (
  outcome_id   BIGSERIAL    NOT NULL,
  course_id    BIGINT       NOT NULL,
  position     SMALLINT     NOT NULL,
  outcome_text VARCHAR(300) NOT NULL,
  CONSTRAINT course_learning_outcomes_pkey PRIMARY KEY (outcome_id),
  CONSTRAINT course_learning_outcomes_position_check CHECK (position > 0)
);
CREATE UNIQUE INDEX outcome_position_unique ON course_learning_outcomes (course_id, position);

CREATE TABLE course_submissions (
  submission_id    BIGSERIAL       NOT NULL,
  course_id        BIGINT          NOT NULL,
  submitted_at     TIMESTAMPTZ(6)  NOT NULL DEFAULT now(),
  decision         review_decision,
  reviewer_comment TEXT,
  reviewed_by      VARCHAR(120),
  decided_at       TIMESTAMPTZ(6),
  CONSTRAINT course_submissions_pkey PRIMARY KEY (submission_id),
  CONSTRAINT course_submissions_check CHECK ((decision IS NULL) = (decided_at IS NULL))
);
CREATE UNIQUE INDEX course_submissions_one_pending ON course_submissions (course_id) WHERE decision IS NULL;

CREATE TABLE coming_soon_items (
  item_id         SERIAL       NOT NULL,
  subject_id      SMALLINT,
  title           VARCHAR(150) NOT NULL,
  description     VARCHAR(500),
  expected_launch DATE,
  display_order   SMALLINT     NOT NULL DEFAULT 0,
  is_active       BOOLEAN      NOT NULL DEFAULT true,
  CONSTRAINT coming_soon_items_pkey PRIMARY KEY (item_id)
);

CREATE TABLE motivational_content (
  content_id    SERIAL            NOT NULL,
  quote_text    VARCHAR(500),
  attribution   VARCHAR(120),
  image_file_id BIGINT,
  placement     content_placement NOT NULL DEFAULT 'both',
  display_order SMALLINT          NOT NULL DEFAULT 0,
  is_active     BOOLEAN           NOT NULL DEFAULT true,
  CONSTRAINT motivational_content_pkey PRIMARY KEY (content_id),
  CONSTRAINT motivational_content_check CHECK (quote_text IS NOT NULL OR image_file_id IS NOT NULL)
);

-- -----------------------------------------------------------------------------
-- Curriculum: Course -> Unit -> Subunit -> Lesson
-- -----------------------------------------------------------------------------
CREATE TABLE course_units (
  unit_id          BIGSERIAL    NOT NULL,
  course_id        BIGINT       NOT NULL,
  syllabus_unit_id INTEGER,
  title            VARCHAR(200) NOT NULL,
  position         SMALLINT     NOT NULL,
  CONSTRAINT course_units_pkey PRIMARY KEY (unit_id),
  CONSTRAINT course_units_position_check CHECK (position > 0)
);
CREATE UNIQUE INDEX unit_position_unique ON course_units (course_id, position);

CREATE TABLE course_subunits (
  subunit_id          BIGSERIAL    NOT NULL,
  unit_id             BIGINT       NOT NULL,
  syllabus_subunit_id INTEGER,
  title               VARCHAR(200) NOT NULL,
  position            SMALLINT     NOT NULL,
  CONSTRAINT course_subunits_pkey PRIMARY KEY (subunit_id),
  CONSTRAINT course_subunits_position_check CHECK (position > 0)
);
CREATE UNIQUE INDEX subunit_position_unique ON course_subunits (unit_id, position);

CREATE TABLE lessons (
  lesson_id        BIGSERIAL         NOT NULL,
  subunit_id       BIGINT            NOT NULL,
  title            VARCHAR(200)      NOT NULL,
  description      TEXT,
  position         SMALLINT          NOT NULL,
  visibility       lesson_visibility NOT NULL DEFAULT 'draft',
  is_free_preview  BOOLEAN           NOT NULL DEFAULT false,
  video_id         BIGINT,
  ppq_display_mode ppq_display_mode,
  created_at       TIMESTAMPTZ(6)    NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ(6)    NOT NULL DEFAULT now(),
  CONSTRAINT lessons_pkey PRIMARY KEY (lesson_id),
  CONSTRAINT lessons_position_check CHECK (position > 0)
);
CREATE UNIQUE INDEX lessons_video_id_key ON lessons (video_id);
CREATE UNIQUE INDEX lesson_position_unique ON lessons (subunit_id, position);

CREATE TABLE video_chapters (
  chapter_id          BIGSERIAL    NOT NULL,
  video_id            BIGINT       NOT NULL,
  start_seconds       INTEGER      NOT NULL,
  title               VARCHAR(200) NOT NULL,
  syllabus_subunit_id INTEGER,
  CONSTRAINT video_chapters_pkey PRIMARY KEY (chapter_id),
  CONSTRAINT video_chapters_start_seconds_check CHECK (start_seconds >= 0)
);
CREATE UNIQUE INDEX video_chapters_video_id_start_seconds_key ON video_chapters (video_id, start_seconds);

CREATE TABLE lesson_attachments (
  attachment_id BIGSERIAL       NOT NULL,
  lesson_id     BIGINT          NOT NULL,
  file_id       BIGINT          NOT NULL,
  display_name  VARCHAR(200)    NOT NULL,
  kind          attachment_kind NOT NULL DEFAULT 'other',
  position      SMALLINT        NOT NULL,
  CONSTRAINT lesson_attachments_pkey PRIMARY KEY (attachment_id),
  CONSTRAINT lesson_attachments_position_check CHECK (position > 0)
);
CREATE UNIQUE INDEX attachment_position_unique ON lesson_attachments (lesson_id, position);

CREATE TABLE past_paper_questions (
  ppq_id              BIGSERIAL NOT NULL,
  lesson_id           BIGINT    NOT NULL,
  paper_year          SMALLINT  NOT NULL,
  question_number     SMALLINT  NOT NULL,
  syllabus_subunit_id INTEGER,
  question_text       TEXT,
  image_file_id       BIGINT,
  chapter_id          BIGINT,
  position            SMALLINT  NOT NULL,
  CONSTRAINT past_paper_questions_pkey PRIMARY KEY (ppq_id),
  CONSTRAINT past_paper_questions_paper_year_check CHECK (paper_year BETWEEN 1980 AND 2100),
  CONSTRAINT past_paper_questions_question_number_check CHECK (question_number > 0),
  CONSTRAINT past_paper_questions_position_check CHECK (position > 0),
  CONSTRAINT past_paper_questions_check CHECK (question_text IS NOT NULL OR image_file_id IS NOT NULL)
);
CREATE UNIQUE INDEX past_paper_questions_chapter_id_key ON past_paper_questions (chapter_id);
CREATE UNIQUE INDEX past_paper_questions_lesson_id_paper_year_question_number_key ON past_paper_questions (lesson_id, paper_year, question_number);
CREATE UNIQUE INDEX ppq_position_unique ON past_paper_questions (lesson_id, position);

-- -----------------------------------------------------------------------------
-- Quizzes
-- -----------------------------------------------------------------------------
CREATE TABLE quizzes (
  quiz_id            BIGSERIAL      NOT NULL,
  course_id          BIGINT,
  lesson_id          BIGINT,
  title              VARCHAR(200)   NOT NULL,
  instructions       TEXT,
  pass_mark_percent  NUMERIC(5,2)   NOT NULL DEFAULT 80.00,
  is_required        BOOLEAN        NOT NULL DEFAULT false,
  shuffle_questions  BOOLEAN        NOT NULL DEFAULT false,
  shuffle_options    BOOLEAN        NOT NULL DEFAULT false,
  time_limit_seconds INTEGER,
  status             quiz_status    NOT NULL DEFAULT 'draft',
  created_at         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT quizzes_pkey PRIMARY KEY (quiz_id),
  CONSTRAINT quizzes_pass_mark_percent_check CHECK (pass_mark_percent > 0 AND pass_mark_percent <= 100),
  CONSTRAINT quizzes_time_limit_seconds_check CHECK (time_limit_seconds > 0),
  CONSTRAINT quiz_one_parent CHECK (num_nonnulls(course_id, lesson_id) = 1),
  CONSTRAINT practice_quiz_not_required CHECK (NOT is_required OR course_id IS NOT NULL)
);
CREATE INDEX quizzes_course_id_idx ON quizzes (course_id);
CREATE INDEX quizzes_lesson_id_idx ON quizzes (lesson_id);

CREATE TABLE quiz_questions (
  question_id      BIGSERIAL      NOT NULL,
  quiz_id          BIGINT         NOT NULL,
  position         SMALLINT       NOT NULL,
  question_text    TEXT,
  image_file_id    BIGINT,
  explanation      TEXT,
  review_lesson_id BIGINT,
  archived_at      TIMESTAMPTZ(6),
  created_at       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT quiz_questions_pkey PRIMARY KEY (question_id),
  CONSTRAINT quiz_questions_position_check CHECK (position > 0),
  CONSTRAINT quiz_questions_check CHECK (question_text IS NOT NULL OR image_file_id IS NOT NULL)
);
CREATE UNIQUE INDEX quiz_questions_quiz_id_question_id_key ON quiz_questions (quiz_id, question_id);
CREATE UNIQUE INDEX question_position_unique ON quiz_questions (quiz_id, position);

CREATE TABLE quiz_options (
  option_id     BIGSERIAL NOT NULL,
  question_id   BIGINT    NOT NULL,
  position      SMALLINT  NOT NULL,
  option_text   TEXT,
  image_file_id BIGINT,
  is_correct    BOOLEAN   NOT NULL DEFAULT false,
  CONSTRAINT quiz_options_pkey PRIMARY KEY (option_id),
  CONSTRAINT quiz_options_position_check CHECK (position BETWEEN 1 AND 5),
  CONSTRAINT quiz_options_check CHECK (option_text IS NOT NULL OR image_file_id IS NOT NULL)
);
CREATE UNIQUE INDEX quiz_options_question_id_option_id_key ON quiz_options (question_id, option_id);
CREATE UNIQUE INDEX option_position_unique ON quiz_options (question_id, position);
CREATE UNIQUE INDEX quiz_options_one_correct ON quiz_options (question_id) WHERE is_correct;

-- -----------------------------------------------------------------------------
-- Learning: enrolments, progress, attempts, notes, activity
-- -----------------------------------------------------------------------------
CREATE TABLE enrolments (
  enrolment_id  BIGSERIAL        NOT NULL,
  student_id    BIGINT           NOT NULL,
  course_id     BIGINT           NOT NULL,
  status        enrolment_status NOT NULL DEFAULT 'active',
  enrolled_at   TIMESTAMPTZ(6)   NOT NULL DEFAULT now(),
  unenrolled_at TIMESTAMPTZ(6),
  completed_at  TIMESTAMPTZ(6),
  CONSTRAINT enrolments_pkey PRIMARY KEY (enrolment_id),
  CONSTRAINT enrolments_check CHECK ((status = 'unenrolled') = (unenrolled_at IS NOT NULL))
);
CREATE UNIQUE INDEX one_enrolment_per_course ON enrolments (student_id, course_id);
CREATE INDEX enrolments_course_id_idx ON enrolments (course_id);

CREATE TABLE lesson_progress (
  enrolment_id              BIGINT            NOT NULL,
  lesson_id                 BIGINT            NOT NULL,
  resume_position_seconds   INTEGER           NOT NULL DEFAULT 0,
  furthest_position_seconds INTEGER           NOT NULL DEFAULT 0,
  completed_at              TIMESTAMPTZ(6),
  completion_method         completion_method,
  first_opened_at           TIMESTAMPTZ(6)    NOT NULL DEFAULT now(),
  last_opened_at            TIMESTAMPTZ(6)    NOT NULL DEFAULT now(),
  CONSTRAINT lesson_progress_pkey PRIMARY KEY (enrolment_id, lesson_id),
  CONSTRAINT lesson_progress_resume_position_seconds_check CHECK (resume_position_seconds >= 0),
  CONSTRAINT lesson_progress_furthest_position_seconds_check CHECK (furthest_position_seconds >= 0),
  CONSTRAINT lesson_progress_check CHECK ((completed_at IS NULL) = (completion_method IS NULL))
);
CREATE INDEX lesson_progress_lesson_id_idx ON lesson_progress (lesson_id);
CREATE INDEX lesson_progress_enrolment_id_last_opened_at_idx ON lesson_progress (enrolment_id, last_opened_at DESC);

CREATE TABLE quiz_attempts (
  attempt_id        BIGSERIAL      NOT NULL,
  enrolment_id      BIGINT         NOT NULL,
  quiz_id           BIGINT         NOT NULL,
  attempt_number    INTEGER        NOT NULL,
  shuffle_seed      INTEGER        NOT NULL,
  started_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deadline_at       TIMESTAMPTZ(6),
  submitted_at      TIMESTAMPTZ(6),
  pass_mark_percent NUMERIC(5,2)   NOT NULL,
  question_count    SMALLINT,
  correct_count     SMALLINT,
  score_percent     NUMERIC(5,2),
  passed            BOOLEAN,
  CONSTRAINT quiz_attempts_pkey PRIMARY KEY (attempt_id),
  CONSTRAINT quiz_attempts_attempt_number_check CHECK (attempt_number > 0),
  CONSTRAINT quiz_attempts_question_count_check CHECK (question_count > 0),
  CONSTRAINT quiz_attempts_correct_count_check CHECK (correct_count >= 0),
  CONSTRAINT quiz_attempts_check CHECK (correct_count <= question_count),
  CONSTRAINT quiz_attempts_check1 CHECK ((submitted_at IS NULL) = (correct_count IS NULL)
                                     AND (submitted_at IS NULL) = (question_count IS NULL))
);
CREATE UNIQUE INDEX quiz_attempts_attempt_id_quiz_id_key ON quiz_attempts (attempt_id, quiz_id);
CREATE UNIQUE INDEX quiz_attempts_enrolment_id_quiz_id_attempt_number_key ON quiz_attempts (enrolment_id, quiz_id, attempt_number);
CREATE UNIQUE INDEX quiz_attempts_one_open ON quiz_attempts (enrolment_id, quiz_id) WHERE submitted_at IS NULL;
CREATE INDEX quiz_attempts_quiz_id_idx ON quiz_attempts (quiz_id);

CREATE TABLE quiz_attempt_answers (
  attempt_id         BIGINT         NOT NULL,
  quiz_id            BIGINT         NOT NULL,
  question_id        BIGINT         NOT NULL,
  display_position   SMALLINT       NOT NULL,
  selected_option_id BIGINT,
  answered_at        TIMESTAMPTZ(6),
  is_correct         BOOLEAN,
  CONSTRAINT quiz_attempt_answers_pkey PRIMARY KEY (attempt_id, question_id),
  CONSTRAINT quiz_attempt_answers_display_position_check CHECK (display_position > 0),
  CONSTRAINT quiz_attempt_answers_check CHECK ((selected_option_id IS NULL) = (answered_at IS NULL))
);
CREATE UNIQUE INDEX quiz_attempt_answers_attempt_id_display_position_key ON quiz_attempt_answers (attempt_id, display_position);
CREATE INDEX quiz_attempt_answers_question_id_idx ON quiz_attempt_answers (question_id);

CREATE TABLE lesson_notes (
  note_id      BIGSERIAL      NOT NULL,
  enrolment_id BIGINT         NOT NULL,
  lesson_id    BIGINT         NOT NULL,
  body         TEXT           NOT NULL,
  created_at   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT lesson_notes_pkey PRIMARY KEY (note_id),
  CONSTRAINT lesson_notes_body_check CHECK (length(body) BETWEEN 1 AND 5000)
);
CREATE INDEX lesson_notes_enrolment_id_lesson_id_idx ON lesson_notes (enrolment_id, lesson_id);

CREATE TABLE study_activity_days (
  student_id      BIGINT  NOT NULL,
  activity_date   DATE    NOT NULL,
  seconds_studied INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT study_activity_days_pkey PRIMARY KEY (student_id, activity_date),
  CONSTRAINT study_activity_days_seconds_studied_check CHECK (seconds_studied BETWEEN 0 AND 86400)
);

-- -----------------------------------------------------------------------------
-- Reviews, reports, feedback, notifications
-- -----------------------------------------------------------------------------
CREATE TABLE course_reviews (
  review_id    BIGSERIAL      NOT NULL,
  enrolment_id BIGINT         NOT NULL,
  rating       SMALLINT       NOT NULL,
  comment      VARCHAR(2000),
  created_at   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT course_reviews_pkey PRIMARY KEY (review_id),
  CONSTRAINT course_reviews_rating_check CHECK (rating BETWEEN 1 AND 5)
);
CREATE UNIQUE INDEX course_reviews_enrolment_id_key ON course_reviews (enrolment_id);

CREATE TABLE review_replies (
  review_id  BIGINT         NOT NULL,
  body       VARCHAR(2000)  NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT review_replies_pkey PRIMARY KEY (review_id)
);

CREATE TABLE problem_reports (
  report_id        BIGSERIAL       NOT NULL,
  reporter_id      BIGINT,
  lesson_id        BIGINT,
  quiz_question_id BIGINT,
  ppq_id           BIGINT,
  category         report_category NOT NULL,
  description      VARCHAR(2000)   NOT NULL,
  status           report_status   NOT NULL DEFAULT 'open',
  created_at       TIMESTAMPTZ(6)  NOT NULL DEFAULT now(),
  resolved_at      TIMESTAMPTZ(6),
  CONSTRAINT problem_reports_pkey PRIMARY KEY (report_id),
  CONSTRAINT report_one_target CHECK (num_nonnulls(lesson_id, quiz_question_id, ppq_id) = 1)
);
CREATE INDEX problem_reports_lesson_id_idx ON problem_reports (lesson_id);

CREATE TABLE platform_feedback (
  feedback_id  BIGSERIAL      NOT NULL,
  user_id      BIGINT,
  rating       SMALLINT,
  message      VARCHAR(4000)  NOT NULL,
  page_context VARCHAR(200),
  created_at   TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT platform_feedback_pkey PRIMARY KEY (feedback_id),
  CONSTRAINT platform_feedback_rating_check CHECK (rating BETWEEN 1 AND 5)
);

CREATE TABLE notifications (
  notification_id BIGSERIAL         NOT NULL,
  user_id         BIGINT            NOT NULL,
  kind            notification_kind NOT NULL,
  course_id       BIGINT,
  review_id       BIGINT,
  title           VARCHAR(200)      NOT NULL,
  body            TEXT,
  created_at      TIMESTAMPTZ(6)    NOT NULL DEFAULT now(),
  read_at         TIMESTAMPTZ(6),
  emailed_at      TIMESTAMPTZ(6),
  CONSTRAINT notifications_pkey PRIMARY KEY (notification_id)
);
CREATE INDEX notifications_user_id_created_at_idx ON notifications (user_id, created_at DESC);
CREATE INDEX notifications_user_id_idx ON notifications (user_id);

-- -----------------------------------------------------------------------------
-- Foreign keys
-- -----------------------------------------------------------------------------
ALTER TABLE schools ADD CONSTRAINT schools_district_id_fkey FOREIGN KEY (district_id) REFERENCES districts (district_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE syllabus_units ADD CONSTRAINT syllabus_units_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES subjects (subject_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE syllabus_subunits ADD CONSTRAINT syllabus_subunits_syllabus_unit_id_fkey FOREIGN KEY (syllabus_unit_id) REFERENCES syllabus_units (syllabus_unit_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE user_sessions ADD CONSTRAINT user_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE auth_tokens ADD CONSTRAINT auth_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE media_files ADD CONSTRAINT media_files_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE videos ADD CONSTRAINT videos_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE videos ADD CONSTRAINT videos_source_file_id_fkey FOREIGN KEY (source_file_id) REFERENCES media_files (file_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE videos ADD CONSTRAINT videos_thumbnail_file_id_fkey FOREIGN KEY (thumbnail_file_id) REFERENCES media_files (file_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE video_renditions ADD CONSTRAINT video_renditions_video_id_fkey FOREIGN KEY (video_id) REFERENCES videos (video_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE student_profiles ADD CONSTRAINT student_profiles_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools (school_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE student_profiles ADD CONSTRAINT student_profiles_district_id_fkey FOREIGN KEY (district_id) REFERENCES districts (district_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE student_profiles ADD CONSTRAINT student_profiles_photo_file_id_fkey FOREIGN KEY (photo_file_id) REFERENCES media_files (file_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE student_profiles ADD CONSTRAINT student_profiles_student_id_role_fkey FOREIGN KEY (student_id, role) REFERENCES users (user_id, role) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE tutor_profiles ADD CONSTRAINT tutor_profiles_photo_file_id_fkey FOREIGN KEY (photo_file_id) REFERENCES media_files (file_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE tutor_profiles ADD CONSTRAINT tutor_profiles_tutor_id_role_fkey FOREIGN KEY (tutor_id, role) REFERENCES users (user_id, role) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE tutor_subjects ADD CONSTRAINT tutor_subjects_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES tutor_profiles (tutor_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE tutor_subjects ADD CONSTRAINT tutor_subjects_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES subjects (subject_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE tutor_social_links ADD CONSTRAINT tutor_social_links_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES tutor_profiles (tutor_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE tutor_qualifications ADD CONSTRAINT tutor_qualifications_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES tutor_profiles (tutor_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE qualification_documents ADD CONSTRAINT qualification_documents_qualification_id_fkey FOREIGN KEY (qualification_id) REFERENCES tutor_qualifications (qualification_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE qualification_documents ADD CONSTRAINT qualification_documents_file_id_fkey FOREIGN KEY (file_id) REFERENCES media_files (file_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE tutor_achievements ADD CONSTRAINT tutor_achievements_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES tutor_profiles (tutor_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE courses ADD CONSTRAINT courses_tutor_id_fkey FOREIGN KEY (tutor_id) REFERENCES tutor_profiles (tutor_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE courses ADD CONSTRAINT courses_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES subjects (subject_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE courses ADD CONSTRAINT courses_thumbnail_file_id_fkey FOREIGN KEY (thumbnail_file_id) REFERENCES media_files (file_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE courses ADD CONSTRAINT courses_preview_video_id_fkey FOREIGN KEY (preview_video_id) REFERENCES videos (video_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE courses ADD CONSTRAINT courses_question_document_file_id_fkey FOREIGN KEY (question_document_file_id) REFERENCES media_files (file_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE course_learning_outcomes ADD CONSTRAINT course_learning_outcomes_course_id_fkey FOREIGN KEY (course_id) REFERENCES courses (course_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE course_submissions ADD CONSTRAINT course_submissions_course_id_fkey FOREIGN KEY (course_id) REFERENCES courses (course_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE coming_soon_items ADD CONSTRAINT coming_soon_items_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES subjects (subject_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE motivational_content ADD CONSTRAINT motivational_content_image_file_id_fkey FOREIGN KEY (image_file_id) REFERENCES media_files (file_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE course_units ADD CONSTRAINT course_units_course_id_fkey FOREIGN KEY (course_id) REFERENCES courses (course_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE course_units ADD CONSTRAINT course_units_syllabus_unit_id_fkey FOREIGN KEY (syllabus_unit_id) REFERENCES syllabus_units (syllabus_unit_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE course_subunits ADD CONSTRAINT course_subunits_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES course_units (unit_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE course_subunits ADD CONSTRAINT course_subunits_syllabus_subunit_id_fkey FOREIGN KEY (syllabus_subunit_id) REFERENCES syllabus_subunits (syllabus_subunit_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE lessons ADD CONSTRAINT lessons_subunit_id_fkey FOREIGN KEY (subunit_id) REFERENCES course_subunits (subunit_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE lessons ADD CONSTRAINT lessons_video_id_fkey FOREIGN KEY (video_id) REFERENCES videos (video_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE video_chapters ADD CONSTRAINT video_chapters_video_id_fkey FOREIGN KEY (video_id) REFERENCES videos (video_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE video_chapters ADD CONSTRAINT video_chapters_syllabus_subunit_id_fkey FOREIGN KEY (syllabus_subunit_id) REFERENCES syllabus_subunits (syllabus_subunit_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE lesson_attachments ADD CONSTRAINT lesson_attachments_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES lessons (lesson_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE lesson_attachments ADD CONSTRAINT lesson_attachments_file_id_fkey FOREIGN KEY (file_id) REFERENCES media_files (file_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE past_paper_questions ADD CONSTRAINT past_paper_questions_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES lessons (lesson_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE past_paper_questions ADD CONSTRAINT past_paper_questions_syllabus_subunit_id_fkey FOREIGN KEY (syllabus_subunit_id) REFERENCES syllabus_subunits (syllabus_subunit_id) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE past_paper_questions ADD CONSTRAINT past_paper_questions_image_file_id_fkey FOREIGN KEY (image_file_id) REFERENCES media_files (file_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE past_paper_questions ADD CONSTRAINT past_paper_questions_chapter_id_fkey FOREIGN KEY (chapter_id) REFERENCES video_chapters (chapter_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE quizzes ADD CONSTRAINT quizzes_course_id_fkey FOREIGN KEY (course_id) REFERENCES courses (course_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE quizzes ADD CONSTRAINT quizzes_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES lessons (lesson_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE quiz_questions ADD CONSTRAINT quiz_questions_quiz_id_fkey FOREIGN KEY (quiz_id) REFERENCES quizzes (quiz_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE quiz_questions ADD CONSTRAINT quiz_questions_image_file_id_fkey FOREIGN KEY (image_file_id) REFERENCES media_files (file_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE quiz_questions ADD CONSTRAINT quiz_questions_review_lesson_id_fkey FOREIGN KEY (review_lesson_id) REFERENCES lessons (lesson_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE quiz_options ADD CONSTRAINT quiz_options_question_id_fkey FOREIGN KEY (question_id) REFERENCES quiz_questions (question_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE quiz_options ADD CONSTRAINT quiz_options_image_file_id_fkey FOREIGN KEY (image_file_id) REFERENCES media_files (file_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE enrolments ADD CONSTRAINT enrolments_student_id_fkey FOREIGN KEY (student_id) REFERENCES student_profiles (student_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE enrolments ADD CONSTRAINT enrolments_course_id_fkey FOREIGN KEY (course_id) REFERENCES courses (course_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE lesson_progress ADD CONSTRAINT lesson_progress_enrolment_id_fkey FOREIGN KEY (enrolment_id) REFERENCES enrolments (enrolment_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE lesson_progress ADD CONSTRAINT lesson_progress_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES lessons (lesson_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE quiz_attempts ADD CONSTRAINT quiz_attempts_enrolment_id_fkey FOREIGN KEY (enrolment_id) REFERENCES enrolments (enrolment_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE quiz_attempts ADD CONSTRAINT quiz_attempts_quiz_id_fkey FOREIGN KEY (quiz_id) REFERENCES quizzes (quiz_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE quiz_attempt_answers ADD CONSTRAINT quiz_attempt_answers_attempt_id_quiz_id_fkey FOREIGN KEY (attempt_id, quiz_id) REFERENCES quiz_attempts (attempt_id, quiz_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE quiz_attempt_answers ADD CONSTRAINT quiz_attempt_answers_quiz_id_question_id_fkey FOREIGN KEY (quiz_id, question_id) REFERENCES quiz_questions (quiz_id, question_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE quiz_attempt_answers ADD CONSTRAINT quiz_attempt_answers_question_id_selected_option_id_fkey FOREIGN KEY (question_id, selected_option_id) REFERENCES quiz_options (question_id, option_id) ON DELETE RESTRICT ON UPDATE NO ACTION;
ALTER TABLE lesson_notes ADD CONSTRAINT lesson_notes_enrolment_id_fkey FOREIGN KEY (enrolment_id) REFERENCES enrolments (enrolment_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE lesson_notes ADD CONSTRAINT lesson_notes_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES lessons (lesson_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE study_activity_days ADD CONSTRAINT study_activity_days_student_id_fkey FOREIGN KEY (student_id) REFERENCES student_profiles (student_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE course_reviews ADD CONSTRAINT course_reviews_enrolment_id_fkey FOREIGN KEY (enrolment_id) REFERENCES enrolments (enrolment_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE review_replies ADD CONSTRAINT review_replies_review_id_fkey FOREIGN KEY (review_id) REFERENCES course_reviews (review_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE problem_reports ADD CONSTRAINT problem_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE problem_reports ADD CONSTRAINT problem_reports_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES lessons (lesson_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE problem_reports ADD CONSTRAINT problem_reports_quiz_question_id_fkey FOREIGN KEY (quiz_question_id) REFERENCES quiz_questions (question_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE problem_reports ADD CONSTRAINT problem_reports_ppq_id_fkey FOREIGN KEY (ppq_id) REFERENCES past_paper_questions (ppq_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE platform_feedback ADD CONSTRAINT platform_feedback_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE notifications ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE notifications ADD CONSTRAINT notifications_course_id_fkey FOREIGN KEY (course_id) REFERENCES courses (course_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE notifications ADD CONSTRAINT notifications_review_id_fkey FOREIGN KEY (review_id) REFERENCES course_reviews (review_id) ON DELETE CASCADE ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- Reference records from the DBML
-- -----------------------------------------------------------------------------
INSERT INTO subjects (code, name_si, name_en, stream) VALUES
  ('COMBINED_MATHS', 'සංයුක්ත ගණිතය', 'Combined Mathematics', 'physical_science'),
  ('PHYSICS', 'භෞතික විද්‍යාව', 'Physics', 'physical_science'),
  ('CHEMISTRY', 'රසායන විද්‍යාව', 'Chemistry', 'physical_science');

INSERT INTO districts (name_en, name_si) VALUES
  ('Colombo', 'කොළඹ'),
  ('Gampaha', 'ගම්පහ'),
  ('Kalutara', 'කළුතර'),
  ('Kandy', 'මහනුවර'),
  ('Matale', 'මාතලේ'),
  ('Nuwara Eliya', 'නුවරඑළිය'),
  ('Galle', 'ගාල්ල'),
  ('Matara', 'මාතර'),
  ('Hambantota', 'හම්බන්තොට'),
  ('Jaffna', 'යාපනය'),
  ('Kilinochchi', 'කිලිනොච්චිය'),
  ('Mannar', 'මන්නාරම'),
  ('Vavuniya', 'වවුනියාව'),
  ('Mullaitivu', 'මුලතිව්'),
  ('Batticaloa', 'මඩකලපුව'),
  ('Ampara', 'අම්පාර'),
  ('Trincomalee', 'ත්‍රිකුණාමලය'),
  ('Kurunegala', 'කුරුණෑගල'),
  ('Puttalam', 'පුත්තලම'),
  ('Anuradhapura', 'අනුරාධපුරය'),
  ('Polonnaruwa', 'පොළොන්නරුව'),
  ('Badulla', 'බදුල්ල'),
  ('Monaragala', 'මොණරාගල'),
  ('Ratnapura', 'රත්නපුර'),
  ('Kegalle', 'කෑගල්ල');
