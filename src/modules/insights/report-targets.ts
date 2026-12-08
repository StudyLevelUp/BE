import type { Prisma } from '../../generated/prisma/client';
import type { ReportTargetDto } from './dto/insights.dto';

/** Longest question text shown as a report label. */
const LABEL_LENGTH = 80;

/** Reports about anything inside one course: lessons, quiz questions, past-paper questions. */
export function reportsInCourseWhere(courseId: bigint): Prisma.ProblemReportWhereInput {
  const lessonInCourse: Prisma.LessonWhereInput = { subunit: { unit: { courseId } } };
  return {
    OR: [
      { lesson: lessonInCourse },
      { quizQuestion: { quiz: { OR: [{ courseId }, { lesson: lessonInCourse }] } } },
      { pastPaperQuestion: { lesson: lessonInCourse } },
    ],
  };
}

/** Enough of each possible target to label it. Archived quiz questions are included. */
export const reportTargetSelect = {
  lesson: { select: { id: true, title: true } },
  quizQuestion: {
    select: {
      id: true,
      quizId: true,
      position: true,
      questionText: true,
      quiz: { select: { title: true, lessonId: true } },
    },
  },
  pastPaperQuestion: {
    select: { id: true, lessonId: true, paperYear: true, questionNumber: true },
  },
} satisfies Prisma.ProblemReportSelect;

type ReportTargetRow = Prisma.ProblemReportGetPayload<{ select: typeof reportTargetSelect }>;

function shorten(text: string): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > LABEL_LENGTH ? `${single.slice(0, LABEL_LENGTH - 1)}…` : single;
}

/**
 * The report's single target (database check `report_one_target`), as a
 * plain object for `ReportTargetDto`.
 */
export function toReportTarget(row: ReportTargetRow): ReportTargetDto {
  if (row.lesson) {
    return {
      type: 'LESSON',
      id: row.lesson.id,
      label: row.lesson.title,
      lessonId: row.lesson.id,
      quizId: null,
    };
  }
  if (row.quizQuestion) {
    const q = row.quizQuestion;
    const text = q.questionText?.trim();
    return {
      type: 'QUIZ_QUESTION',
      id: q.id,
      label: text ? shorten(text) : `${q.quiz.title}: question ${q.position}`,
      lessonId: q.quiz.lessonId,
      quizId: q.quizId,
    };
  }
  if (row.pastPaperQuestion) {
    const p = row.pastPaperQuestion;
    return {
      type: 'PAST_PAPER_QUESTION',
      id: p.id,
      label: `${p.paperYear} Q${p.questionNumber}`,
      lessonId: p.lessonId,
      quizId: null,
    };
  }
  // Unreachable while report_one_target holds; fail loudly rather than mislabel.
  throw new Error('Problem report without a target');
}
