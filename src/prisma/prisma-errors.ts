import { Prisma } from '../generated/prisma/client';

/**
 * True for a unique-constraint violation (P2002), optionally only when the
 * constraint metadata mentions `field` (a column or index name). Driver
 * adapters report the constraint in different shapes, so the metadata is
 * searched as text.
 */
export function isUniqueViolation(error: unknown, field?: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002')
    return false;
  return field === undefined || JSON.stringify(error.meta ?? {}).includes(field);
}
