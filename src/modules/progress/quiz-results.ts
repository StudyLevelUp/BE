import type { Prisma } from '../../generated/prisma/client';
import { toDto } from '../../common/serialization/serialization';
import type { CourseQuizRow } from './course-structure.service';
import { QuizResultDto } from './dto/dashboard.dto';
import { attemptSummary, summarizeAttempts, type AttemptRow } from './learning-status';

/** Columns `summarizeAttempts` needs; spread into a Prisma `select`. */
export const attemptRowSelect = {
  quizId: true,
  startedAt: true,
  submittedAt: true,
  scorePercent: true,
  passed: true,
} satisfies Prisma.QuizAttemptSelect;

/** Quizzes of a course with one enrolment's results (S-DASH-02, S-PLY-01). */
export function buildQuizResults(
  quizzes: readonly CourseQuizRow[],
  attempts: readonly AttemptRow[],
): QuizResultDto[] {
  const summaries = summarizeAttempts(attempts);
  return quizzes.map((quiz) => {
    const summary = attemptSummary(summaries, quiz.id);
    return toDto(QuizResultDto, {
      quizId: quiz.id,
      title: quiz.title,
      isRequired: quiz.isRequired,
      lessonId: quiz.lessonId,
      questionCount: quiz.questionCount,
      status: summary.status,
      attemptCount: summary.attemptCount,
      bestScorePercent: summary.bestScorePercent,
      lastScorePercent: summary.lastScorePercent,
      lastAttemptAt: summary.lastAttemptAt,
    });
  });
}
