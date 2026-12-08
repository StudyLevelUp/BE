/**
 * T-QUA-08 year rules (pure, unit-tested). They match the schema checks
 * (`end_not_before_start`, `end_or_current`, years 1950-2100) and add
 * "sensible" bounds: a start year cannot be in the future, and an end year
 * at most 10 years ahead (an expected completion).
 */
export const EARLIEST_YEAR = 1950;
export const MAX_YEARS_AHEAD = 10;

export interface QualificationYears {
  startYear: number;
  endYear: number | null;
  isCurrentlyStudying: boolean;
}

export interface FieldProblem {
  field: string;
  messages: string[];
}

export function qualificationYearProblems(
  q: QualificationYears,
  currentYear: number,
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  if (q.startYear < EARLIEST_YEAR || q.startYear > currentYear) {
    problems.push({
      field: 'startYear',
      messages: [`Enter a start year between ${EARLIEST_YEAR} and ${currentYear}.`],
    });
  }
  if (q.isCurrentlyStudying) {
    if (q.endYear !== null) {
      problems.push({
        field: 'endYear',
        messages: ['Leave the end year empty while you are still studying.'],
      });
    }
  } else if (q.endYear === null) {
    problems.push({
      field: 'endYear',
      messages: ['Enter the end year, or mark it as currently studying.'],
    });
  } else if (q.endYear < q.startYear) {
    problems.push({
      field: 'endYear',
      messages: ['The end year cannot be before the start year.'],
    });
  } else if (q.endYear > currentYear + MAX_YEARS_AHEAD) {
    problems.push({
      field: 'endYear',
      messages: [`Enter an end year up to ${currentYear + MAX_YEARS_AHEAD}.`],
    });
  }
  return problems;
}

export function achievementYearProblems(year: number | null, currentYear: number): FieldProblem[] {
  return year !== null && (year < EARLIEST_YEAR || year > currentYear)
    ? [
        {
          field: 'achievedYear',
          messages: [`Enter a year between ${EARLIEST_YEAR} and ${currentYear}.`],
        },
      ]
    : [];
}
