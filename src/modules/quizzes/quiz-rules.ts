/**
 * Pure quiz rules: seeded shuffling (S-QZ-09, T-QZ-09), scoring and the pass
 * rule (S-QZ-04..07), publish validation (T-QZ-07). No I/O, unit-tested.
 */

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 5;

/** mulberry32: small, fast, deterministic PRNG over a 32-bit seed. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Fisher-Yates with a seeded PRNG: the same seed always gives the same order. */
export function shuffleSeeded<T>(items: readonly T[], seed: number): T[] {
  const result = [...items];
  const random = mulberry32(seed);
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const a = result[i];
    result[i] = result[j];
    result[j] = a;
  }
  return result;
}

/**
 * Per-question option seed derived from the attempt's stored seed (DESIGN
 * A12), so option order survives a page refresh without an extra column.
 */
export function optionSeed(attemptSeed: number, questionId: bigint): number {
  const low = Number(questionId & 0xffffffffn);
  return (Math.imul(attemptSeed ^ low, 0x9e3779b1) ^ (attemptSeed >>> 16)) >>> 0;
}

/** Options in the order a given attempt shows them. */
export function orderOptions<T extends { position: number }>(
  options: readonly T[],
  shuffle: boolean,
  attemptSeed: number,
  questionId: bigint,
): T[] {
  const byPosition = [...options].sort((a, b) => a.position - b.position);
  return shuffle ? shuffleSeeded(byPosition, optionSeed(attemptSeed, questionId)) : byPosition;
}

export interface AttemptScore {
  questionCount: number;
  correctCount: number;
  /** 0-100 with two decimals, as stored in `score_percent`. */
  scorePercent: number;
  passed: boolean;
}

/**
 * Scores an attempt. Every question in the attempt counts; unanswered
 * questions are wrong. Passed when the score reaches the pass mark (>=).
 */
export function scoreAttempt(
  answers: readonly { isCorrect: boolean }[],
  passMarkPercent: number,
): AttemptScore {
  const questionCount = answers.length;
  const correctCount = answers.filter((answer) => answer.isCorrect).length;
  const scorePercent =
    questionCount === 0 ? 0 : Math.round((correctCount / questionCount) * 10_000) / 100;
  return { questionCount, correctCount, scorePercent, passed: scorePercent >= passMarkPercent };
}

export type QuizProblemCode =
  | 'NO_QUESTIONS'
  | 'TOO_FEW_OPTIONS'
  | 'TOO_MANY_OPTIONS'
  | 'NO_CORRECT_OPTION'
  | 'MULTIPLE_CORRECT_OPTIONS'
  | 'EMPTY_QUESTION'
  | 'EMPTY_OPTION';

export interface QuizProblem {
  code: QuizProblemCode;
  /** 1-based position of the question, when the problem is about one. */
  questionNumber?: number;
  message: string;
}

export interface ValidatableQuestion {
  hasContent: boolean;
  options: readonly { isCorrect: boolean; hasContent: boolean }[];
}

/**
 * T-QZ-07: a quiz can be published (and stay published) only when it has at
 * least one question and every question has text or an image, 2-5 options
 * with content, and exactly one correct option.
 */
export function validateQuizForPublish(questions: readonly ValidatableQuestion[]): QuizProblem[] {
  if (questions.length === 0) {
    return [{ code: 'NO_QUESTIONS', message: 'Add at least one question.' }];
  }
  const problems: QuizProblem[] = [];
  questions.forEach((question, index) => {
    const questionNumber = index + 1;
    const at = `Question ${questionNumber}`;
    if (!question.hasContent) {
      problems.push({
        code: 'EMPTY_QUESTION',
        questionNumber,
        message: `${at} has no text or image.`,
      });
    }
    if (question.options.length < MIN_OPTIONS) {
      problems.push({
        code: 'TOO_FEW_OPTIONS',
        questionNumber,
        message: `${at} needs at least ${MIN_OPTIONS} answer options.`,
      });
    }
    if (question.options.length > MAX_OPTIONS) {
      problems.push({
        code: 'TOO_MANY_OPTIONS',
        questionNumber,
        message: `${at} can have at most ${MAX_OPTIONS} answer options.`,
      });
    }
    const correct = question.options.filter((option) => option.isCorrect).length;
    if (correct === 0) {
      problems.push({
        code: 'NO_CORRECT_OPTION',
        questionNumber,
        message: `${at} has no correct answer marked.`,
      });
    } else if (correct > 1) {
      problems.push({
        code: 'MULTIPLE_CORRECT_OPTIONS',
        questionNumber,
        message: `${at} must have exactly one correct answer.`,
      });
    }
    if (question.options.some((option) => !option.hasContent)) {
      problems.push({
        code: 'EMPTY_OPTION',
        questionNumber,
        message: `${at} has an empty answer option.`,
      });
    }
  });
  return problems;
}
