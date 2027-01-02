import { Prisma } from '../../generated/prisma/client';

/** What a student needs of a question, with the answer they gave. */
export const studentVideoQuestionSelect = (enrolmentId: bigint) =>
  ({
    id: true,
    videoId: true,
    startSeconds: true,
    questionText: true,
    explanation: true,
    options: {
      orderBy: { position: 'asc' },
      select: { id: true, optionText: true, isCorrect: true },
    },
    answers: { where: { enrolmentId }, select: { optionId: true } },
  }) satisfies Prisma.VideoQuestionSelect;

type Row = Prisma.VideoQuestionGetPayload<{
  select: ReturnType<typeof studentVideoQuestionSelect>;
}>;

/**
 * Students see a question only when its time was set for the video they
 * watch and falls inside it.
 */
export function isShownToStudents(
  question: { videoId: bigint | null; startSeconds: number },
  video: { id: bigint; durationSeconds: number | null } | null,
): boolean {
  return (
    video !== null &&
    question.videoId === video.id &&
    (video.durationSeconds === null || question.startSeconds < video.durationSeconds)
  );
}

/** The result of an answer, or null before the student has answered. */
export function videoQuestionResult(row: Pick<Row, 'id' | 'explanation' | 'options' | 'answers'>) {
  const selected = row.answers[0];
  const correct = row.options.find((option) => option.isCorrect);
  if (!selected || !correct) return null;
  return {
    questionId: row.id,
    selectedOptionId: selected.optionId,
    correctOptionId: correct.id,
    isCorrect: selected.optionId === correct.id,
    explanation: row.explanation,
  };
}

/** Never carries the right answer or the explanation before the student has answered. */
export function studentVideoQuestion(row: Row) {
  return {
    id: row.id,
    startSeconds: row.startSeconds,
    questionText: row.questionText,
    options: row.options.map(({ id, optionText }) => ({ id, optionText })),
    result: videoQuestionResult(row),
  };
}
