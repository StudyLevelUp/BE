import { orderedIdsMatching, type ReorderDto } from '../common/dto/reorder.dto';
import { Prisma } from '../generated/prisma/client';
import type { PrismaTx } from './prisma.client';

/**
 * Ordered child lists with a UNIQUE (parent, position) constraint. Postgres
 * checks non-deferrable unique constraints row by row, so rewriting
 * positions in one UPDATE could collide half way: every rewrite first parks
 * the rows above PARK_OFFSET, then writes the final values (T-STR-04).
 */
const ORDERED_LISTS = {
  courseUnits: { table: 'course_units', id: 'unit_id', parent: 'course_id', position: 'position' },
  courseSubunits: {
    table: 'course_subunits',
    id: 'subunit_id',
    parent: 'unit_id',
    position: 'position',
  },
  lessons: { table: 'lessons', id: 'lesson_id', parent: 'subunit_id', position: 'position' },
  lessonAttachments: {
    table: 'lesson_attachments',
    id: 'attachment_id',
    parent: 'lesson_id',
    position: 'position',
  },
  pastPaperQuestions: {
    table: 'past_paper_questions',
    id: 'ppq_id',
    parent: 'lesson_id',
    position: 'position',
  },
  learningOutcomes: {
    table: 'course_learning_outcomes',
    id: 'outcome_id',
    parent: 'course_id',
    position: 'position',
  },
  qualifications: {
    table: 'tutor_qualifications',
    id: 'qualification_id',
    parent: 'tutor_id',
    position: 'sort_order',
  },
  achievements: {
    table: 'tutor_achievements',
    id: 'achievement_id',
    parent: 'tutor_id',
    position: 'sort_order',
  },
} as const;

export type OrderedList = keyof typeof ORDERED_LISTS;

/** Positions are SMALLINT (max 32767) in most tables; lists are far shorter than this. */
const PARK_OFFSET = 10_000;

function parts(list: OrderedList) {
  const spec = ORDERED_LISTS[list];
  // Identifiers come from the constant table above, never from input.
  return {
    table: Prisma.raw(spec.table),
    id: Prisma.raw(spec.id),
    parent: Prisma.raw(spec.parent),
    position: Prisma.raw(spec.position),
  };
}

/** Position for a new last item. */
export async function nextPosition(
  tx: PrismaTx,
  list: OrderedList,
  parentId: bigint,
): Promise<number> {
  const { table, parent, position } = parts(list);
  const [row] = await tx.$queryRaw<{ next: number }[]>`
    SELECT (COALESCE(MAX(${position}), 0) + 1)::int AS next FROM ${table} WHERE ${parent} = ${parentId}`;
  return row?.next ?? 1;
}

/** Closes the gap left by a removed item: everything after it moves up by one. */
export async function closeGap(
  tx: PrismaTx,
  list: OrderedList,
  parentId: bigint,
  removedPosition: number,
): Promise<void> {
  const { table, parent, position } = parts(list);
  await tx.$executeRaw`
    UPDATE ${table} SET ${position} = ${position} + ${PARK_OFFSET}
    WHERE ${parent} = ${parentId} AND ${position} > ${removedPosition}`;
  await tx.$executeRaw`
    UPDATE ${table} SET ${position} = ${position} - ${PARK_OFFSET + 1}
    WHERE ${parent} = ${parentId} AND ${position} > ${PARK_OFFSET}`;
}

/** Ids of a parent's items, in their current order. */
export async function currentOrder(
  tx: PrismaTx,
  list: OrderedList,
  parentId: bigint,
): Promise<bigint[]> {
  const { table, id, parent, position } = parts(list);
  const rows = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT ${id} AS id FROM ${table} WHERE ${parent} = ${parentId} ORDER BY ${position}`;
  return rows.map((row) => row.id);
}

/**
 * Applies a `PUT …/order` body: it must list exactly the parent's items
 * (400 otherwise); positions become 1..n in that order.
 */
export async function reorder(
  tx: PrismaTx,
  list: OrderedList,
  parentId: bigint,
  dto: ReorderDto,
): Promise<void> {
  const ordered = orderedIdsMatching(dto, await currentOrder(tx, list, parentId));
  const { table, id, parent, position } = parts(list);
  await tx.$executeRaw`
    UPDATE ${table} SET ${position} = ${position} + ${PARK_OFFSET} WHERE ${parent} = ${parentId}`;
  await tx.$executeRaw`
    UPDATE ${table} AS t SET ${position} = o.ord
    FROM unnest(${ordered}::bigint[]) WITH ORDINALITY AS o(item_id, ord)
    WHERE t.${id} = o.item_id AND t.${parent} = ${parentId}`;
}
