import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { PrismaTx } from '../../prisma/prisma.client';

function unknownTag(field: string): AppException {
  return AppException.badRequest(
    ErrorCode.VALIDATION_FAILED,
    'Choose a syllabus topic of this course’s subject.',
    [{ field, messages: ['Not part of this subject’s syllabus.'] }],
  );
}

/** T-STR-05: a unit's syllabus unit must belong to the course's subject. */
export async function assertSyllabusUnit(
  tx: PrismaTx,
  courseId: bigint,
  syllabusUnitId: number,
): Promise<void> {
  const found = await tx.syllabusUnit.count({
    where: { id: syllabusUnitId, subject: { courses: { some: { id: courseId } } } },
  });
  if (found === 0) throw unknownTag('syllabusUnitId');
}

/**
 * A syllabus subunit of the course's subject; when the course unit above is
 * tagged, the subunit must sit inside that syllabus unit (S-PLY-03 labels
 * stay consistent).
 */
export async function assertSyllabusSubunit(
  tx: PrismaTx,
  courseId: bigint,
  syllabusSubunitId: number,
  withinSyllabusUnitId: number | null = null,
  field = 'syllabusSubunitId',
): Promise<void> {
  const found = await tx.syllabusSubunit.count({
    where: {
      id: syllabusSubunitId,
      syllabusUnit: {
        subject: { courses: { some: { id: courseId } } },
        ...(withinSyllabusUnitId !== null ? { id: withinSyllabusUnitId } : {}),
      },
    },
  });
  if (found === 0) throw unknownTag(field);
}
