-- Fuzzy and Singlish course search (S-CAT-03): each course's normalised text
-- and its loose Latin sound, kept up to date by CourseSearchIndexService.
ALTER TABLE courses ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
CREATE INDEX courses_search_text_trgm_idx ON courses USING gin (search_text gin_trgm_ops);
