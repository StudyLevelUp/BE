import { describe, expect, it } from 'vitest';
import {
  optionSeed,
  orderOptions,
  scoreAttempt,
  shuffleSeeded,
  validateQuizForPublish,
  type ValidatableQuestion,
} from './quiz-rules';

const answers = (correct: number, wrong: number) => [
  ...Array.from({ length: correct }, () => ({ isCorrect: true })),
  ...Array.from({ length: wrong }, () => ({ isCorrect: false })),
];

describe('scoreAttempt (S-QZ-04..07)', () => {
  it('passes at exactly the pass mark', () => {
    expect(scoreAttempt(answers(8, 2), 80)).toEqual({
      questionCount: 10,
      correctCount: 8,
      scorePercent: 80,
      passed: true,
    });
  });

  it('fails just below the pass mark', () => {
    const result = scoreAttempt(answers(7, 3), 80);
    expect(result.scorePercent).toBe(70);
    expect(result.passed).toBe(false);
  });

  it('rounds to two decimals without rounding a fail up to a pass', () => {
    const result = scoreAttempt(answers(2, 1), 66.67);
    expect(result.scorePercent).toBe(66.67);
    expect(result.passed).toBe(true);
    expect(scoreAttempt(answers(2, 1), 67).passed).toBe(false);
  });

  it('counts unanswered questions as wrong', () => {
    // An unanswered question arrives as isCorrect: false from the answer rows.
    expect(scoreAttempt(answers(1, 3), 50).scorePercent).toBe(25);
  });

  it('scores an empty attempt as 0 and passes only a 0 pass mark', () => {
    expect(scoreAttempt([], 80)).toEqual({
      questionCount: 0,
      correctCount: 0,
      scorePercent: 0,
      passed: false,
    });
    expect(scoreAttempt([], 0).passed).toBe(true);
  });

  it('gives 100 for all correct', () => {
    expect(scoreAttempt(answers(10, 0), 100)).toMatchObject({ scorePercent: 100, passed: true });
  });
});

describe('seeded shuffling (S-QZ-09)', () => {
  const items = Array.from({ length: 20 }, (_, i) => i);

  it('is a permutation and repeatable for the same seed', () => {
    const a = shuffleSeeded(items, 12345);
    expect([...a].sort((x, y) => x - y)).toEqual(items);
    expect(shuffleSeeded(items, 12345)).toEqual(a);
    expect(shuffleSeeded(items, 54321)).not.toEqual(a);
  });

  it('does not modify its input', () => {
    const input = [1, 2, 3];
    shuffleSeeded(input, 7);
    expect(input).toEqual([1, 2, 3]);
  });

  it('orders options by position unless shuffling, and per question', () => {
    const options = [
      { id: 'c', position: 3 },
      { id: 'a', position: 1 },
      { id: 'b', position: 2 },
      { id: 'd', position: 4 },
      { id: 'e', position: 5 },
    ];
    expect(orderOptions(options, false, 99, 1n).map((o) => o.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
    ]);
    const shuffled = orderOptions(options, true, 99, 1n);
    expect(orderOptions(options, true, 99, 1n)).toEqual(shuffled);
    expect(optionSeed(99, 1n)).not.toBe(optionSeed(99, 2n));
  });
});

describe('validateQuizForPublish (T-QZ-07)', () => {
  const good: ValidatableQuestion = {
    hasContent: true,
    options: [
      { isCorrect: true, hasContent: true },
      { isCorrect: false, hasContent: true },
    ],
  };

  it('accepts valid questions', () => {
    expect(validateQuizForPublish([good, good])).toEqual([]);
  });

  it('needs at least one question', () => {
    expect(validateQuizForPublish([]).map((p) => p.code)).toEqual(['NO_QUESTIONS']);
  });

  it('reports each problem with its question number', () => {
    const problems = validateQuizForPublish([
      good,
      { hasContent: false, options: [{ isCorrect: false, hasContent: false }] },
      {
        hasContent: true,
        options: Array.from({ length: 6 }, () => ({ isCorrect: true, hasContent: true })),
      },
    ]);
    expect(problems.map((p) => [p.questionNumber, p.code])).toEqual([
      [2, 'EMPTY_QUESTION'],
      [2, 'TOO_FEW_OPTIONS'],
      [2, 'NO_CORRECT_OPTION'],
      [2, 'EMPTY_OPTION'],
      [3, 'TOO_MANY_OPTIONS'],
      [3, 'MULTIPLE_CORRECT_OPTIONS'],
    ]);
  });
});
