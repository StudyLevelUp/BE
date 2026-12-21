-- Fuzzy and Singlish course search (S-CAT-03), kept by CourseSearchIndexService.
--   search_text      the course's searchable text, normalised (NFC, no Sinhala
--                    joiners, lower case): title, descriptions, subject, tutor,
--                    exam year, medium, outcomes, outline and syllabus titles.
--   search_sound     the same text romanised and loosened ("bautika" for භෞතික),
--                    for Singlish and misspelt words.
--   search_stale_at  set when anything in search_text changes (triggers below);
--                    the service rebuilds those courses and clears it.
-- Search reads only these two trigram-indexed columns, so it stays an index
-- lookup however many courses there are.

ALTER TABLE courses
  ADD COLUMN search_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN search_sound TEXT NOT NULL DEFAULT '',
  ADD COLUMN search_stale_at TIMESTAMPTZ DEFAULT clock_timestamp();

CREATE INDEX courses_search_text_trgm_idx ON courses USING gin (search_text gin_trgm_ops);
CREATE INDEX courses_search_sound_trgm_idx ON courses USING gin (search_sound gin_trgm_ops);
CREATE INDEX courses_search_stale_at_idx ON courses (search_stale_at);

-- A course whose own searchable columns change.
CREATE FUNCTION courses_search_stale_self() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_stale_at := clock_timestamp();
  RETURN NEW;
END $$;

CREATE TRIGGER courses_search_stale_trg
  BEFORE UPDATE OF title, short_description, full_description, target_exam_year, medium,
    subject_id, tutor_id ON courses
  FOR EACH ROW EXECUTE FUNCTION courses_search_stale_self();

-- Rows that belong to a course (outcomes, units): OLD and NEW course.
CREATE FUNCTION courses_search_stale_by_course() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE courses SET search_stale_at = clock_timestamp()
  WHERE course_id IN (OLD.course_id, NEW.course_id);
  RETURN NULL;
END $$;

CREATE TRIGGER course_learning_outcomes_search_stale_trg
  AFTER INSERT OR DELETE OR UPDATE OF outcome_text, course_id ON course_learning_outcomes
  FOR EACH ROW EXECUTE FUNCTION courses_search_stale_by_course();

CREATE TRIGGER course_units_search_stale_trg
  AFTER INSERT OR DELETE OR UPDATE OF title, syllabus_unit_id, course_id ON course_units
  FOR EACH ROW EXECUTE FUNCTION courses_search_stale_by_course();

CREATE FUNCTION courses_search_stale_by_unit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE courses SET search_stale_at = clock_timestamp()
  WHERE course_id IN (SELECT u.course_id FROM course_units u WHERE u.unit_id IN (OLD.unit_id, NEW.unit_id));
  RETURN NULL;
END $$;

CREATE TRIGGER course_subunits_search_stale_trg
  AFTER INSERT OR DELETE OR UPDATE OF title, syllabus_subunit_id, unit_id ON course_subunits
  FOR EACH ROW EXECUTE FUNCTION courses_search_stale_by_unit();

CREATE FUNCTION courses_search_stale_by_subunit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE courses SET search_stale_at = clock_timestamp()
  WHERE course_id IN (
    SELECT u.course_id FROM course_subunits s JOIN course_units u ON u.unit_id = s.unit_id
    WHERE s.subunit_id IN (OLD.subunit_id, NEW.subunit_id));
  RETURN NULL;
END $$;

CREATE TRIGGER lessons_search_stale_trg
  AFTER INSERT OR DELETE OR UPDATE OF title, visibility, subunit_id ON lessons
  FOR EACH ROW EXECUTE FUNCTION courses_search_stale_by_subunit();

-- Shared names: every course of the subject, tutor or syllabus entry.
CREATE FUNCTION courses_search_stale_by_subject() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE courses SET search_stale_at = clock_timestamp() WHERE subject_id = NEW.subject_id;
  RETURN NULL;
END $$;

CREATE TRIGGER subjects_search_stale_trg
  AFTER UPDATE OF name_en, name_si, code ON subjects
  FOR EACH ROW EXECUTE FUNCTION courses_search_stale_by_subject();

CREATE FUNCTION courses_search_stale_by_tutor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE courses SET search_stale_at = clock_timestamp() WHERE tutor_id = NEW.tutor_id;
  RETURN NULL;
END $$;

CREATE TRIGGER tutor_profiles_search_stale_trg
  AFTER UPDATE OF display_name ON tutor_profiles
  FOR EACH ROW EXECUTE FUNCTION courses_search_stale_by_tutor();

CREATE FUNCTION courses_search_stale_by_syllabus_unit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE courses SET search_stale_at = clock_timestamp()
  WHERE course_id IN (SELECT u.course_id FROM course_units u WHERE u.syllabus_unit_id = NEW.syllabus_unit_id);
  RETURN NULL;
END $$;

CREATE TRIGGER syllabus_units_search_stale_trg
  AFTER UPDATE OF title_si, title_en ON syllabus_units
  FOR EACH ROW EXECUTE FUNCTION courses_search_stale_by_syllabus_unit();

CREATE FUNCTION courses_search_stale_by_syllabus_subunit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE courses SET search_stale_at = clock_timestamp()
  WHERE course_id IN (
    SELECT u.course_id FROM course_subunits s JOIN course_units u ON u.unit_id = s.unit_id
    WHERE s.syllabus_subunit_id = NEW.syllabus_subunit_id);
  RETURN NULL;
END $$;

CREATE TRIGGER syllabus_subunits_search_stale_trg
  AFTER UPDATE OF title_si, title_en ON syllabus_subunits
  FOR EACH ROW EXECUTE FUNCTION courses_search_stale_by_syllabus_subunit();

-- Word-similarity threshold for the `<%` operator (pg_trgm default 0.6), as a
-- database default so search needs no extra round trip to set it. Measured on
-- the pilot courses: real misspellings score 0.57 and up ("kinamatics"),
-- unrelated words up to 0.47. Without this setting search still works, with
-- the stricter default, so a role that may not change database settings
-- only gets a notice. Sinhala words keep 0.6 in the query itself.
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET pg_trgm.word_similarity_threshold = 0.55', current_database());
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'pg_trgm.word_similarity_threshold not set (no privilege); search uses 0.6';
END $$;
