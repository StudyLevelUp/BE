import { Prisma } from '../../generated/prisma/client';

/**
 * Soft delete for `quiz_questions.archived_at`, the only soft-delete column in
 * the schema. Questions that students have already answered cannot be
 * hard-deleted (quiz_attempt_answers -> quiz_questions is ON DELETE RESTRICT),
 * so the builder archives them instead.
 *
 * - Top-level reads of `quizQuestion` exclude archived rows unless the caller
 *   puts the `archivedAt` key in `where` itself. Passing
 *   `archivedAt: undefined` is the explicit "include archived" escape hatch.
 * - `quizQuestion.archive(id)` soft-deletes and works inside `$transaction`.
 *   `(quiz_id, position)` is unique across archived rows too, so archiving
 *   also moves the question to a parking position above
 *   ARCHIVED_POSITION_BASE; active questions keep positions 1..n.
 * - Nested reads (`include: { questions: ... }`) are NOT filtered by query
 *   extensions; use `activeQuizQuestionWhere` there.
 */
export const activeQuizQuestionWhere = { archivedAt: null } satisfies Prisma.QuizQuestionWhereInput;

/** Archived questions are parked at positions above this (SMALLINT allows up to 32767). */
export const ARCHIVED_POSITION_BASE = 20_000;
/** Temporary positions used while rewriting the order of active questions. */
export const REORDER_TEMP_POSITION_BASE = 10_000;

type WhereArgs = { where?: Prisma.QuizQuestionWhereInput };

function withActiveFilter<T extends WhereArgs>(args: T): T {
  if (args.where && 'archivedAt' in args.where) {
    return args;
  }
  return { ...args, where: { ...args.where, ...activeQuizQuestionWhere } };
}

export const archivableQuizQuestionsExtension = Prisma.defineExtension({
  name: 'archivable-quiz-questions',
  query: {
    quizQuestion: {
      findMany({ args, query }) {
        return query(withActiveFilter(args));
      },
      findFirst({ args, query }) {
        return query(withActiveFilter(args));
      },
      findFirstOrThrow({ args, query }) {
        return query(withActiveFilter(args));
      },
      count({ args, query }) {
        return query(withActiveFilter(args));
      },
    },
  },
  model: {
    quizQuestion: {
      async archive(this: unknown, id: bigint): Promise<void> {
        const ctx = Prisma.getExtensionContext(this) as unknown as {
          findUniqueOrThrow(args: {
            where: { id: bigint };
            select: { quizId: true };
          }): Promise<{ quizId: bigint }>;
          count(args: { where: Prisma.QuizQuestionWhereInput }): Promise<number>;
          update(args: Prisma.QuizQuestionUpdateArgs): Promise<unknown>;
        };
        const { quizId } = await ctx.findUniqueOrThrow({ where: { id }, select: { quizId: true } });
        const archived = await ctx.count({ where: { quizId, archivedAt: { not: null } } });
        await ctx.update({
          where: { id },
          data: { archivedAt: new Date(), position: ARCHIVED_POSITION_BASE + archived + 1 },
        });
      },
    },
  },
});
