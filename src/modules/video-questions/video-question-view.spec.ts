import { describe, expect, it } from 'vitest';
import { isShownToStudents, studentVideoQuestion } from './video-question-view';

const row = {
  id: 1n,
  videoId: 9n,
  startSeconds: 40,
  questionText: 'a = ?',
  explanation: 'a = F / m',
  options: [
    { id: 11n, optionText: '0.2', isCorrect: false },
    { id: 12n, optionText: '5', isCorrect: true },
  ],
  answers: [] as { optionId: bigint }[],
};

describe('studentVideoQuestion', () => {
  it('hides the right answer and the explanation until the student has answered', () => {
    const shown = studentVideoQuestion(row);
    expect(shown.result).toBeNull();
    expect(Object.keys(shown)).not.toContain('explanation');
    expect(shown.options).toEqual([
      { id: 11n, optionText: '0.2' },
      { id: 12n, optionText: '5' },
    ]);
  });

  it('tells a right answer from a wrong one', () => {
    expect(studentVideoQuestion({ ...row, answers: [{ optionId: 12n }] }).result).toMatchObject({
      isCorrect: true,
      correctOptionId: 12n,
      explanation: 'a = F / m',
    });
    expect(studentVideoQuestion({ ...row, answers: [{ optionId: 11n }] }).result).toMatchObject({
      isCorrect: false,
      selectedOptionId: 11n,
      correctOptionId: 12n,
    });
  });
});

describe('isShownToStudents', () => {
  it('needs the video the time was set for, and a time inside it', () => {
    expect(isShownToStudents(row, { id: 9n, durationSeconds: 100 })).toBe(true);
    expect(isShownToStudents(row, { id: 9n, durationSeconds: 40 })).toBe(false);
    expect(isShownToStudents(row, { id: 10n, durationSeconds: 100 })).toBe(false);
    expect(isShownToStudents({ ...row, videoId: null }, { id: 9n, durationSeconds: 100 })).toBe(
      false,
    );
    expect(isShownToStudents(row, null)).toBe(false);
  });
});
