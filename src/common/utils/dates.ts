/**
 * Calendar dates in Sri Lanka time (Asia/Colombo, UTC+05:30, no DST). Study
 * streaks count the student's local days, not UTC days.
 */
const COLOMBO_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Colombo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` of the given instant in Sri Lanka. */
export function colomboDateString(instant: Date = new Date()): string {
  return COLOMBO_DATE.format(instant);
}

/** A `DATE` column value: UTC midnight of the Sri Lankan calendar day. */
export function colomboDate(instant: Date = new Date()): Date {
  return new Date(`${colomboDateString(instant)}T00:00:00.000Z`);
}

/** `YYYY-MM-DD` of a `DATE` column value (Prisma returns UTC midnight). */
export function dateColumnToString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** The `DATE` value `days` days before `date`. */
export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Whole days between two `DATE` values (b - a). */
export function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / DAY_MS);
}
