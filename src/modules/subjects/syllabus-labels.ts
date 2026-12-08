import type { Prisma } from '../../generated/prisma/client';

/** Select for a syllabus unit rendered as a SyllabusLabelDto. */
export const syllabusUnitLabelSelect = {
  id: true,
  unitNumber: true,
  titleSi: true,
  titleEn: true,
} satisfies Prisma.SyllabusUnitSelect;

/** Select for a syllabus subunit; already in SyllabusLabelDto shape. */
export const syllabusSubunitLabelSelect = {
  id: true,
  code: true,
  titleSi: true,
  titleEn: true,
} satisfies Prisma.SyllabusSubunitSelect;

export type SyllabusUnitLabelRow = Prisma.SyllabusUnitGetPayload<{
  select: typeof syllabusUnitLabelSelect;
}>;

/** Syllabus unit as a label: its number is the code (S-PLY-03). */
export function syllabusUnitLabel(unit: SyllabusUnitLabelRow | null) {
  return unit
    ? { id: unit.id, code: String(unit.unitNumber), titleSi: unit.titleSi, titleEn: unit.titleEn }
    : null;
}
