import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { jsonReplacer } from '../../../app.setup';
import {
  createClassSerializerInterceptor,
  toDto,
} from '../../../common/serialization/serialization';
import { AttemptDto, AttemptReviewDto, QuizPreviewDto } from './student-quiz.dto';

/**
 * Spec §5.2: correct answers and explanations must never reach a student
 * before the attempt is submitted. The service builds these DTOs from
 * database rows that do contain `isCorrect` and `explanation`; this test
 * feeds such rows through `toDto` and the real global serializer.
 */

const option = (id: bigint, isCorrect: boolean) => ({
  id,
  position: Number(id),
  optionText: `Option ${id}`,
  imageUrl: null,
  isCorrect,
  questionId: 1n,
});

const question = (id: bigint) => ({
  id,
  number: Number(id),
  position: Number(id),
  questionText: `Question ${id}`,
  imageUrl: null,
  explanation: 'Because physics.',
  isCorrect: true,
  correctOptionId: id * 10n,
  reviewLessonId: 5n,
  selectedOptionId: null,
  options: [option(id * 10n, true), option(id * 10n + 1n, false)],
});

const attemptRow = {
  id: 7n,
  quizId: 3n,
  quizTitle: 'Final quiz',
  attemptNumber: 1,
  startedAt: new Date('2026-12-01T00:00:00Z'),
  deadlineAt: null,
  remainingSeconds: null,
  passMarkPercent: 80,
  answeredCount: 0,
  correctCount: 2,
  scorePercent: 100,
  questions: [question(1n), question(2n)],
};

async function serialize(value: object): Promise<string> {
  const interceptor = createClassSerializerInterceptor(new Reflector());
  class TestController {
    handler(): void {}
  }
  const context = {
    getHandler: () => TestController.prototype.handler,
    getClass: () => TestController,
  } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of(value) };
  const stream = await interceptor.intercept(context, next);
  const body: unknown = await lastValueFrom(stream);
  return JSON.stringify(body, jsonReplacer);
}

describe('student quiz serialization (no isCorrect leak)', () => {
  it('drops isCorrect, explanations and correct ids from an attempt in progress', async () => {
    const json = await serialize(toDto(AttemptDto, attemptRow));
    expect(json).not.toMatch(/isCorrect|explanation|correctOptionId|correctCount|scorePercent/);
    expect(json).not.toContain('reviewLessonId');

    const parsed = JSON.parse(json) as {
      questions: { id: string; options: Record<string, unknown>[] }[];
    };
    expect(parsed.questions).toHaveLength(2);
    expect(Object.keys(parsed.questions[0]?.options[0] ?? {}).sort()).toEqual([
      'id',
      'imageUrl',
      'optionText',
    ]);
  });

  it('drops them from the tutor preview too', async () => {
    const json = await serialize(
      toDto(QuizPreviewDto, {
        id: 3n,
        title: 'Final quiz',
        instructions: null,
        passMarkPercent: 80,
        timeLimitSeconds: null,
        questions: [question(1n)],
      }),
    );
    expect(json).not.toMatch(/isCorrect|explanation/);
    expect(json).toContain('Option 10');
  });

  it('shows correct answers only in the review after submission', async () => {
    const json = await serialize(
      toDto(AttemptReviewDto, {
        result: { attemptId: 7n, quizId: 3n, passed: true },
        questions: [{ ...question(1n), options: [{ ...option(10n, true), isSelected: true }] }],
      }),
    );
    expect(json).toContain('"isCorrect":true');
    expect(json).toContain('Because physics.');
  });
});
