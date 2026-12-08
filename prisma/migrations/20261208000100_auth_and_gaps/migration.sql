-- =============================================================================
-- [GAP] ADDITIONS TO THE ORIGINAL SCHEMA (database/schema.sql)
--
-- Everything here is additive: no existing column, constraint or table is
-- changed or dropped. Each block names the spec feature that needs it. See the
-- "Gap analysis" section of docs/DESIGN.md for the reasoning.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- G1. Back-office role (§8.6). The design has no admin; the team needs a login
--     to approve tutors and courses without raw SQL. `course_submissions.
--     reviewed_by` stays free text and receives the admin's email.
--     (Safe in a transaction on PG 12+ because the value is not used here.)
-- -----------------------------------------------------------------------------
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'admin';

-- -----------------------------------------------------------------------------
-- G2. Account lockout after repeated failed logins (S-AUTH-02, T-AUTH-02, §6
--     hardening).
-- -----------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN failed_login_count SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN locked_until TIMESTAMPTZ(6),
  ADD CONSTRAINT users_failed_login_count_check CHECK (failed_login_count >= 0);

-- -----------------------------------------------------------------------------
-- G3. Refresh-token rotation with reuse detection (S-AUTH-03/05, T-AUTH-03).
--     One row per issued token; rows of one login share family_id (the `sid`
--     claim). is_persistent keeps the "stay logged in" lifetime across
--     rotations. last_seen_at serves as lastUsedAt.
-- -----------------------------------------------------------------------------
ALTER TABLE user_sessions
  ADD COLUMN family_id UUID,
  ADD COLUMN replaced_by_id UUID,
  ADD COLUMN is_persistent BOOLEAN NOT NULL DEFAULT false;
UPDATE user_sessions SET family_id = session_id WHERE family_id IS NULL;
ALTER TABLE user_sessions ALTER COLUMN family_id SET NOT NULL;
ALTER TABLE user_sessions
  ADD CONSTRAINT user_sessions_replaced_by_id_fkey FOREIGN KEY (replaced_by_id)
  REFERENCES user_sessions (session_id) ON DELETE SET NULL ON UPDATE NO ACTION;
CREATE INDEX user_sessions_family_id_idx ON user_sessions (family_id);
CREATE INDEX user_sessions_expires_at_idx ON user_sessions (expires_at);

-- -----------------------------------------------------------------------------
-- G4. Attempt limit for 6-digit SMS reset codes (S-AUTH-04: max 5 attempts).
-- -----------------------------------------------------------------------------
ALTER TABLE auth_tokens
  ADD COLUMN attempt_count SMALLINT NOT NULL DEFAULT 0,
  ADD CONSTRAINT auth_tokens_attempt_count_check CHECK (attempt_count >= 0);
CREATE INDEX auth_tokens_expires_at_idx ON auth_tokens (expires_at);

-- -----------------------------------------------------------------------------
-- G5. Resumable direct-to-storage video uploads (T-VID-01/02): S3 multipart
--     upload id, part size and expiry, so uploads can be paused, resumed,
--     aborted and cleaned up by the scheduler.
-- -----------------------------------------------------------------------------
CREATE TYPE upload_status AS ENUM ('pending', 'completed', 'aborted');

CREATE TABLE upload_sessions (
  upload_id         UUID           NOT NULL DEFAULT gen_random_uuid(),
  user_id           BIGINT         NOT NULL,
  video_id          BIGINT         NOT NULL,
  storage_key       TEXT           NOT NULL,
  s3_upload_id      TEXT           NOT NULL,
  original_filename VARCHAR(255)   NOT NULL,
  mime_type         VARCHAR(100)   NOT NULL,
  size_bytes        BIGINT         NOT NULL,
  part_size_bytes   INTEGER        NOT NULL,
  status            upload_status  NOT NULL DEFAULT 'pending',
  created_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  expires_at        TIMESTAMPTZ(6) NOT NULL,
  completed_at      TIMESTAMPTZ(6),
  CONSTRAINT upload_sessions_pkey PRIMARY KEY (upload_id),
  CONSTRAINT upload_sessions_size_bytes_check CHECK (size_bytes > 0),
  CONSTRAINT upload_sessions_part_size_bytes_check CHECK (part_size_bytes >= 5242880),
  CONSTRAINT upload_sessions_completed_check CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);
CREATE UNIQUE INDEX upload_sessions_storage_key_key ON upload_sessions (storage_key);
CREATE INDEX upload_sessions_status_expires_at_idx ON upload_sessions (status, expires_at);
CREATE INDEX upload_sessions_video_id_idx ON upload_sessions (video_id);
ALTER TABLE upload_sessions ADD CONSTRAINT upload_sessions_user_id_fkey FOREIGN KEY (user_id)
  REFERENCES users (user_id) ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE upload_sessions ADD CONSTRAINT upload_sessions_video_id_fkey FOREIGN KEY (video_id)
  REFERENCES videos (video_id) ON DELETE CASCADE ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- G6. External transcoding job/asset id, so the provider webhook can find the
--     video (T-VID-02).
-- -----------------------------------------------------------------------------
ALTER TABLE videos ADD COLUMN provider_job_id TEXT;
CREATE UNIQUE INDEX videos_provider_job_id_key ON videos (provider_job_id);

-- -----------------------------------------------------------------------------
-- G7. "Structural change after publish" flag (T-PUB-05). Set when units,
--     lessons or quiz questions change while a course is UNPUBLISHED;
--     republishing then requires a new review.
-- -----------------------------------------------------------------------------
ALTER TABLE courses ADD COLUMN requires_review BOOLEAN NOT NULL DEFAULT false;

-- -----------------------------------------------------------------------------
-- G8. Cached rating aggregate (S-CAT-01/04, S-CRS-05, T-CRS-06, T-INS-02):
--     catalogue cards and "highest rated" sorting without a join + GROUP BY
--     over every review. Maintained transactionally by the reviews service.
-- -----------------------------------------------------------------------------
CREATE TABLE course_rating_stats (
  course_id      BIGINT         NOT NULL,
  rating_count   INTEGER        NOT NULL DEFAULT 0,
  rating_sum     INTEGER        NOT NULL DEFAULT 0,
  average_rating NUMERIC(3,2)   NOT NULL DEFAULT 0,
  star_1_count   INTEGER        NOT NULL DEFAULT 0,
  star_2_count   INTEGER        NOT NULL DEFAULT 0,
  star_3_count   INTEGER        NOT NULL DEFAULT 0,
  star_4_count   INTEGER        NOT NULL DEFAULT 0,
  star_5_count   INTEGER        NOT NULL DEFAULT 0,
  updated_at     TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT course_rating_stats_pkey PRIMARY KEY (course_id),
  CONSTRAINT course_rating_stats_counts_check CHECK (
    rating_count >= 0 AND rating_sum >= 0 AND average_rating BETWEEN 0 AND 5
    AND star_1_count >= 0 AND star_2_count >= 0 AND star_3_count >= 0
    AND star_4_count >= 0 AND star_5_count >= 0
    AND rating_count = star_1_count + star_2_count + star_3_count + star_4_count + star_5_count)
);
CREATE INDEX course_rating_stats_average_rating_rating_count_idx
  ON course_rating_stats (average_rating DESC, rating_count DESC);
ALTER TABLE course_rating_stats ADD CONSTRAINT course_rating_stats_course_id_fkey FOREIGN KEY (course_id)
  REFERENCES courses (course_id) ON DELETE CASCADE ON UPDATE NO ACTION;

-- -----------------------------------------------------------------------------
-- G9. Review moderation by the team (§8.6): hide rather than delete.
-- -----------------------------------------------------------------------------
ALTER TABLE course_reviews
  ADD COLUMN hidden_at TIMESTAMPTZ(6),
  ADD COLUMN hidden_reason VARCHAR(300);

-- Backfill G8 from any existing reviews (hidden reviews are excluded).
INSERT INTO course_rating_stats (course_id) SELECT course_id FROM courses;
UPDATE course_rating_stats s
SET rating_count   = agg.cnt,
    rating_sum     = agg.total,
    average_rating = round(agg.total::numeric / agg.cnt, 2),
    star_1_count   = agg.s1,
    star_2_count   = agg.s2,
    star_3_count   = agg.s3,
    star_4_count   = agg.s4,
    star_5_count   = agg.s5
FROM (
  SELECT e.course_id,
         count(*)::int AS cnt,
         sum(r.rating)::int AS total,
         count(*) FILTER (WHERE r.rating = 1)::int AS s1,
         count(*) FILTER (WHERE r.rating = 2)::int AS s2,
         count(*) FILTER (WHERE r.rating = 3)::int AS s3,
         count(*) FILTER (WHERE r.rating = 4)::int AS s4,
         count(*) FILTER (WHERE r.rating = 5)::int AS s5
  FROM course_reviews r
  JOIN enrolments e ON e.enrolment_id = r.enrolment_id
  WHERE r.hidden_at IS NULL
  GROUP BY e.course_id
) agg
WHERE s.course_id = agg.course_id;

-- -----------------------------------------------------------------------------
-- G10. Search support (S-CAT-03). The design declares courses.search_vector
--      and its GIN index but nothing fills the column. The 'simple'
--      configuration does no stemming or stop words, so Sinhala text is
--      tokenised as-is. Trigram ILIKE on titles and tutor names covers partial
--      words.
-- -----------------------------------------------------------------------------
CREATE FUNCTION courses_search_vector_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_vector :=
      setweight(to_tsvector('simple', coalesce(NEW.title, '')), 'A')
   || setweight(to_tsvector('simple', coalesce(NEW.short_description, '')), 'B')
   || setweight(to_tsvector('simple', coalesce(NEW.full_description, '')), 'C');
  RETURN NEW;
END;
$$;

CREATE TRIGGER courses_search_vector_trg
  BEFORE INSERT OR UPDATE OF title, short_description, full_description ON courses
  FOR EACH ROW EXECUTE FUNCTION courses_search_vector_update();

UPDATE courses SET title = title;

CREATE INDEX tutor_profiles_display_name_trgm_idx ON tutor_profiles USING gin (display_name gin_trgm_ops);

-- -----------------------------------------------------------------------------
-- G11. Indexes for tutor insights (T-INS-06): reports listed per question.
-- -----------------------------------------------------------------------------
CREATE INDEX problem_reports_quiz_question_id_idx ON problem_reports (quiz_question_id);
CREATE INDEX problem_reports_ppq_id_idx ON problem_reports (ppq_id);
