-- Questions inside a lesson video: the video stops at a time and asks the student.
--   video_questions         one multiple-choice question at a time of the lesson's video.
--                           video_id is the video the time was set for. When the lesson
--                           gets another video they differ, and students do not see the
--                           question until the tutor has checked its time.
--   video_question_options  2 to 5 answers, one of them right.
--   video_question_answers  the answer a student gave; one per question and enrolment.

CREATE TABLE video_questions (
  video_question_id BIGSERIAL      NOT NULL,
  lesson_id         BIGINT         NOT NULL,
  video_id          BIGINT,
  start_seconds     INTEGER        NOT NULL,
  question_text     TEXT           NOT NULL,
  explanation       TEXT,
  created_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT video_questions_pkey PRIMARY KEY (video_question_id),
  CONSTRAINT video_question_time_valid CHECK (start_seconds > 0),
  CONSTRAINT video_questions_lesson_id_fkey FOREIGN KEY (lesson_id)
    REFERENCES lessons (lesson_id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT video_questions_video_id_fkey FOREIGN KEY (video_id)
    REFERENCES videos (video_id) ON DELETE SET NULL ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX video_question_time_unique ON video_questions (lesson_id, start_seconds);
CREATE INDEX video_questions_video_id_idx ON video_questions (video_id);

CREATE TABLE video_question_options (
  video_option_id   BIGSERIAL NOT NULL,
  video_question_id BIGINT    NOT NULL,
  position          SMALLINT  NOT NULL,
  option_text       TEXT      NOT NULL,
  is_correct        BOOLEAN   NOT NULL DEFAULT false,
  CONSTRAINT video_question_options_pkey PRIMARY KEY (video_option_id),
  CONSTRAINT video_question_options_video_question_id_fkey FOREIGN KEY (video_question_id)
    REFERENCES video_questions (video_question_id) ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX video_question_options_video_question_id_id_key
  ON video_question_options (video_question_id, video_option_id);
CREATE UNIQUE INDEX video_question_options_one_correct
  ON video_question_options (video_question_id) WHERE is_correct;

CREATE TABLE video_question_answers (
  video_question_id BIGINT         NOT NULL,
  enrolment_id      BIGINT         NOT NULL,
  video_option_id   BIGINT         NOT NULL,
  answered_at       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT video_question_answers_pkey PRIMARY KEY (video_question_id, enrolment_id),
  CONSTRAINT video_question_answers_video_question_id_fkey FOREIGN KEY (video_question_id)
    REFERENCES video_questions (video_question_id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT video_question_answers_enrolment_id_fkey FOREIGN KEY (enrolment_id)
    REFERENCES enrolments (enrolment_id) ON DELETE CASCADE ON UPDATE NO ACTION,
  -- The chosen answer belongs to the question; removing an answer choice also
  -- removes the students' answers that chose it.
  CONSTRAINT video_question_answers_option_fkey FOREIGN KEY (video_question_id, video_option_id)
    REFERENCES video_question_options (video_question_id, video_option_id)
    ON DELETE CASCADE ON UPDATE NO ACTION
);
CREATE INDEX video_question_answers_enrolment_id_idx ON video_question_answers (enrolment_id);
CREATE INDEX video_question_answers_option_idx
  ON video_question_answers (video_question_id, video_option_id);
