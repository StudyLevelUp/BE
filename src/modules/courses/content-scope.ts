import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaTx } from '../../prisma/prisma.client';

/** A subtree of a course's content. */
export type ContentScope =
  { courseId: bigint } | { unitId: bigint } | { subunitId: bigint } | { lessonId: bigint };

export function lessonsInScope(scope: ContentScope): Prisma.LessonWhereInput {
  if ('courseId' in scope) return { subunit: { unit: { courseId: scope.courseId } } };
  if ('unitId' in scope) return { subunit: { unitId: scope.unitId } };
  if ('subunitId' in scope) return { subunitId: scope.subunitId };
  return { id: scope.lessonId };
}

/** Course quizzes belong to a course scope only; practice quizzes follow their lesson. */
export function quizzesInScope(scope: ContentScope): Prisma.QuizWhereInput {
  const lessonQuizzes: Prisma.QuizWhereInput = { lesson: lessonsInScope(scope) };
  return 'courseId' in scope
    ? { OR: [{ courseId: scope.courseId }, lessonQuizzes] }
    : lessonQuizzes;
}

/**
 * Deleting content must not destroy students' quiz results (attempts are
 * ON DELETE RESTRICT): 409 when any quiz in the scope has been attempted.
 */
export async function assertNoQuizAttempts(tx: PrismaTx, scope: ContentScope): Promise<void> {
  const attempts = await tx.quizAttempt.count({ where: { quiz: quizzesInScope(scope) } });
  if (attempts > 0) {
    throw AppException.conflict(
      ErrorCode.CONTENT_HAS_STUDENT_ACTIVITY,
      'Students have taken a quiz in this part of the course, so it cannot be deleted. Mark the lessons as draft to hide them instead.',
    );
  }
}

export interface ScopeMedia {
  videoIds: bigint[];
  fileIds: bigint[];
}

/**
 * Videos and files referenced from a scope, collected before it is deleted
 * so storage can be cleaned up after the transaction (videos are deleted
 * once detached; files only when nothing else uses them).
 */
export async function collectScopeMedia(tx: PrismaTx, scope: ContentScope): Promise<ScopeMedia> {
  const lessonWhere = lessonsInScope(scope);
  const [lessons, attachments, ppqs, questions, options, course] = await Promise.all([
    tx.lesson.findMany({
      where: { ...lessonWhere, videoId: { not: null } },
      select: { videoId: true },
    }),
    tx.lessonAttachment.findMany({ where: { lesson: lessonWhere }, select: { fileId: true } }),
    tx.pastPaperQuestion.findMany({
      where: { lesson: lessonWhere, imageFileId: { not: null } },
      select: { imageFileId: true },
    }),
    tx.quizQuestion.findMany({
      where: { quiz: quizzesInScope(scope), imageFileId: { not: null }, archivedAt: undefined },
      select: { imageFileId: true },
    }),
    tx.quizOption.findMany({
      where: { question: { quiz: quizzesInScope(scope) }, imageFileId: { not: null } },
      select: { imageFileId: true },
    }),
    'courseId' in scope
      ? tx.course.findUnique({
          where: { id: scope.courseId },
          select: { previewVideoId: true, thumbnailFileId: true, questionDocumentFileId: true },
        })
      : Promise.resolve(null),
  ]);
  const videoIds = lessons.flatMap((lesson) => (lesson.videoId === null ? [] : [lesson.videoId]));
  const fileIds = [
    ...attachments.map((attachment) => attachment.fileId),
    ...ppqs.flatMap((ppq) => (ppq.imageFileId === null ? [] : [ppq.imageFileId])),
    ...questions.flatMap((question) =>
      question.imageFileId === null ? [] : [question.imageFileId],
    ),
    ...options.flatMap((option) => (option.imageFileId === null ? [] : [option.imageFileId])),
  ];
  if (course) {
    if (course.previewVideoId !== null) videoIds.push(course.previewVideoId);
    if (course.thumbnailFileId !== null) fileIds.push(course.thumbnailFileId);
    if (course.questionDocumentFileId !== null) fileIds.push(course.questionDocumentFileId);
  }
  return { videoIds, fileIds };
}
