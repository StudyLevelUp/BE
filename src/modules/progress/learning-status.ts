import { addDays, daysBetween } from '../../common/utils/dates';

/** Status of a course or lesson for a student (S-DASH-01, S-PLY-09). */
export enum LearningStatus {
  NotStarted = 'NOT_STARTED',
  InProgress = 'IN_PROGRESS',
  Completed = 'COMPLETED',
}

/** Status of a quiz for a student. */
export enum StudentQuizStatus {
  NotAttempted = 'NOT_ATTEMPTED',
  InProgress = 'IN_PROGRESS',
  Passed = 'PASSED',
  Failed = 'FAILED',
}

export function lessonStatus(
  progress: { completedAt: Date | null } | null | undefined,
): LearningStatus {
  if (!progress) return LearningStatus.NotStarted;
  return progress.completedAt ? LearningStatus.Completed : LearningStatus.InProgress;
}

export interface AttemptRow {
  quizId: bigint;
  startedAt: Date;
  submittedAt: Date | null;
  scorePercent: { toNumber(): number } | null;
  passed: boolean | null;
}

export interface QuizAttemptSummary {
  status: StudentQuizStatus;
  attemptCount: number;
  bestScorePercent: number | null;
  lastScorePercent: number | null;
  lastAttemptAt: Date | null;
  hasOpenAttempt: boolean;
}

const NO_ATTEMPTS: QuizAttemptSummary = {
  status: StudentQuizStatus.NotAttempted,
  attemptCount: 0,
  bestScorePercent: null,
  lastScorePercent: null,
  lastAttemptAt: null,
  hasOpenAttempt: false,
};

/**
 * One summary per quiz from an enrolment's attempts. Passed once means
 * passed (S-QZ-09: unlimited retries; the best result counts).
 */
export function summarizeAttempts(
  attempts: readonly AttemptRow[],
): Map<bigint, QuizAttemptSummary> {
  const byQuiz = new Map<bigint, AttemptRow[]>();
  for (const attempt of attempts) {
    const list = byQuiz.get(attempt.quizId) ?? [];
    list.push(attempt);
    byQuiz.set(attempt.quizId, list);
  }
  const summaries = new Map<bigint, QuizAttemptSummary>();
  for (const [quizId, list] of byQuiz) {
    const submitted = list
      .filter((attempt) => attempt.submittedAt !== null)
      .sort((a, b) => (a.submittedAt?.getTime() ?? 0) - (b.submittedAt?.getTime() ?? 0));
    const scores = submitted.map((attempt) => attempt.scorePercent?.toNumber() ?? 0);
    const last = submitted.at(-1);
    const passed = submitted.some((attempt) => attempt.passed === true);
    const hasOpenAttempt = list.some((attempt) => attempt.submittedAt === null);
    let status: StudentQuizStatus;
    if (passed) status = StudentQuizStatus.Passed;
    else if (hasOpenAttempt) status = StudentQuizStatus.InProgress;
    else if (submitted.length > 0) status = StudentQuizStatus.Failed;
    else status = StudentQuizStatus.NotAttempted;
    summaries.set(quizId, {
      status,
      attemptCount: submitted.length,
      bestScorePercent: scores.length ? Math.max(...scores) : null,
      lastScorePercent: last?.scorePercent?.toNumber() ?? null,
      lastAttemptAt: last?.submittedAt ?? null,
      hasOpenAttempt,
    });
  }
  return summaries;
}

export function attemptSummary(
  summaries: ReadonlyMap<bigint, QuizAttemptSummary>,
  quizId: bigint,
): QuizAttemptSummary {
  return summaries.get(quizId) ?? NO_ATTEMPTS;
}

export interface StreakResult {
  currentStreakDays: number;
  longestStreakDays: number;
}

/**
 * Study streaks from the days (DATE values, any order) with activity
 * (S-DASH-05). The current streak still counts when today has no activity
 * yet but yesterday has, so it does not "break" in the morning.
 */
export function computeStreaks(activeDays: readonly Date[], today: Date): StreakResult {
  const days = [...new Set(activeDays.map((day) => day.getTime()))]
    .sort((a, b) => b - a)
    .map((time) => new Date(time));
  if (days.length === 0) return { currentStreakDays: 0, longestStreakDays: 0 };

  let longest = 1;
  let run = 1;
  for (let i = 1; i < days.length; i += 1) {
    const previous = days[i - 1];
    const current = days[i];
    if (previous && current && daysBetween(current, previous) === 1) {
      run += 1;
      longest = Math.max(longest, run);
    } else {
      run = 1;
    }
  }

  let current = 0;
  const newest = days[0];
  if (newest && daysBetween(newest, today) <= 1) {
    let expected = newest;
    for (const day of days) {
      if (day.getTime() !== expected.getTime()) break;
      current += 1;
      expected = addDays(expected, -1);
    }
  }
  return { currentStreakDays: current, longestStreakDays: Math.max(longest, current) };
}
