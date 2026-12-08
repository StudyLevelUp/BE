import { describe, expect, it } from 'vitest';
import {
  type CompletionFacts,
  isCourseComplete,
  progressPercent,
} from './course-completion.service';

const facts = (overrides: Partial<CompletionFacts>): CompletionFacts => ({
  lessonsTotal: 4,
  lessonsCompleted: 4,
  requiredQuizzesTotal: 1,
  requiredQuizzesPassed: 1,
  ...overrides,
});

describe('isCourseComplete (S-DASH-03)', () => {
  it('is complete with every lesson done and every required quiz passed', () => {
    expect(isCourseComplete(facts({}))).toBe(true);
  });

  it('is not complete while a lesson is left', () => {
    expect(isCourseComplete(facts({ lessonsCompleted: 3 }))).toBe(false);
  });

  it('is not complete until the required quiz is passed', () => {
    expect(isCourseComplete(facts({ requiredQuizzesPassed: 0 }))).toBe(false);
    expect(isCourseComplete(facts({ requiredQuizzesTotal: 2, requiredQuizzesPassed: 1 }))).toBe(
      false,
    );
  });

  it('needs no quiz when the course has no required quiz', () => {
    expect(isCourseComplete(facts({ requiredQuizzesTotal: 0, requiredQuizzesPassed: 0 }))).toBe(
      true,
    );
  });

  it('is never complete without ready lessons', () => {
    expect(
      isCourseComplete({
        lessonsTotal: 0,
        lessonsCompleted: 0,
        requiredQuizzesTotal: 0,
        requiredQuizzesPassed: 0,
      }),
    ).toBe(false);
  });
});

describe('progressPercent', () => {
  it.each([
    [0, 4, 0],
    [1, 3, 33],
    [2, 3, 66],
    [3, 3, 100],
    [5, 3, 100],
    [1, 0, 0],
  ])('%i of %i lessons -> %i%%', (completed, total, expected) => {
    expect(progressPercent(completed, total)).toBe(expected);
  });
});
