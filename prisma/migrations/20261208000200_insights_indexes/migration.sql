-- =============================================================================
-- Phase 6: indexes for tutor insights and the back-office queues.
-- Every other insight query is already served by existing indexes:
-- enrolments(course_id), lesson_progress(lesson_id),
-- quiz_attempt_answers(question_id), problem_reports(lesson_id |
-- quiz_question_id | ppq_id) and course_reviews(enrolment_id).
-- =============================================================================

-- G12. Quiz statistics and hardest questions (T-INS-03/04) only read
--      submitted attempts; open attempts would otherwise be scanned too.
CREATE INDEX quiz_attempts_quiz_submitted_idx
  ON quiz_attempts (quiz_id, submitted_at)
  WHERE submitted_at IS NOT NULL;

-- G13. Report lists filtered by status, newest first (T-INS-06, §8.6).
CREATE INDEX problem_reports_status_created_idx
  ON problem_reports (status, created_at DESC);

-- G14. Back-office review queue: pending submissions, oldest first (§8.6).
CREATE INDEX course_submissions_pending_idx
  ON course_submissions (submitted_at)
  WHERE decision IS NULL;
