import { Injectable } from '@nestjs/common';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import { studentVisibleLessonWhere } from '../../common/authorization/visibility';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { decimalToNumber, toDto, toDtos } from '../../common/serialization/serialization';
import { randomSeed } from '../../common/utils/crypto';
import { Prisma } from '../../generated/prisma/client';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { MediaUrlService } from '../media/media-url.service';
import { CourseCompletionService } from '../progress/course-completion.service';
import { attemptSummary, summarizeAttempts } from '../progress/learning-status';
import { attemptRowSelect } from '../progress/quiz-results';
import {
  AttemptDto,
  AttemptHistoryItemDto,
  AttemptResultDto,
  AttemptReviewDto,
  QuizOverviewDto,
  SavedAnswerDto,
  type SaveAnswerDto,
} from './dto/student-quiz.dto';
import { orderOptions, scoreAttempt, shuffleSeeded } from './quiz-rules';

/** Autosaves arriving this long after the deadline still count (network latency). */
export const ANSWER_GRACE_SECONDS = 5;

const mediaRef = { select: { storageKey: true } } as const;

const attemptCoreSelect = {
  id: true,
  enrolmentId: true,
  quizId: true,
  attemptNumber: true,
  shuffleSeed: true,
  startedAt: true,
  deadlineAt: true,
  submittedAt: true,
  passMarkPercent: true,
  questionCount: true,
  correctCount: true,
  scorePercent: true,
  passed: true,
} satisfies Prisma.QuizAttemptSelect;

type AttemptCore = Prisma.QuizAttemptGetPayload<{ select: typeof attemptCoreSelect }>;

/** Answer rows with everything needed to show (not grade) the questions. */
const answerDisplaySelect = {
  questionId: true,
  displayPosition: true,
  selectedOptionId: true,
  isCorrect: true,
  question: {
    select: {
      questionText: true,
      explanation: true,
      imageFile: mediaRef,
      reviewLesson: { select: { id: true, title: true, visibility: true } },
      options: {
        select: {
          id: true,
          position: true,
          optionText: true,
          isCorrect: true,
          imageFile: mediaRef,
        },
      },
    },
  },
} satisfies Prisma.QuizAttemptAnswerSelect;

type AnswerDisplayRow = Prisma.QuizAttemptAnswerGetPayload<{ select: typeof answerDisplaySelect }>;

function remainingSeconds(deadlineAt: Date | null, now: Date): number | null {
  if (!deadlineAt) return null;
  return Math.max(0, Math.ceil((deadlineAt.getTime() - now.getTime()) / 1000));
}

function isPastDeadline(deadlineAt: Date | null, now: Date, graceSeconds = 0): boolean {
  return deadlineAt !== null && now.getTime() > deadlineAt.getTime() + graceSeconds * 1000;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Student quiz attempts (§8.3, S-QZ-01..13). Correct answers and
 * explanations leave the server only through `review()`, which refuses
 * unsubmitted attempts. Scoring is server-side, against the pass mark
 * snapshotted on the attempt. Attempts are unlimited (S-QZ-12).
 */
@Injectable()
export class QuizAttemptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mediaUrls: MediaUrlService,
    private readonly completion: CourseCompletionService,
  ) {}

  /** Start screen: settings, my results so far, and an open attempt to resume. */
  async overview(enrolment: EnrolmentContext, quizId: bigint): Promise<QuizOverviewDto> {
    const [quiz, attempts] = await Promise.all([
      this.prisma.quiz.findUniqueOrThrow({
        where: { id: quizId },
        select: {
          id: true,
          title: true,
          instructions: true,
          courseId: true,
          lessonId: true,
          isRequired: true,
          passMarkPercent: true,
          timeLimitSeconds: true,
        },
      }),
      this.prisma.quizAttempt.findMany({
        where: { enrolmentId: enrolment.enrolmentId, quizId },
        select: { ...attemptRowSelect, id: true },
      }),
    ]);
    const questionCount = await this.prisma.quizQuestion.count({ where: { quizId } });
    const summary = attemptSummary(summarizeAttempts(attempts), quizId);
    return toDto(QuizOverviewDto, {
      ...quiz,
      passMarkPercent: quiz.passMarkPercent.toNumber(),
      questionCount,
      status: summary.status,
      attemptCount: summary.attemptCount,
      bestScorePercent: summary.bestScorePercent,
      openAttemptId: attempts.find((attempt) => attempt.submittedAt === null)?.id ?? null,
    });
  }

  /**
   * S-QZ-02: returns the open attempt (created: false) or starts a new one.
   * An open attempt whose time ran out is submitted first, as it stands.
   */
  async start(
    enrolment: EnrolmentContext,
    quizId: bigint,
  ): Promise<{ attempt: AttemptDto; created: boolean }> {
    let outcome: { attemptId: bigint; created: boolean };
    try {
      outcome = await this.prisma.$transaction((tx) => this.startInTx(tx, enrolment, quizId));
    } catch (error) {
      // A concurrent request opened an attempt first (quiz_attempts_one_open).
      if (!isUniqueViolation(error)) throw error;
      const open = await this.prisma.quizAttempt.findFirstOrThrow({
        where: { enrolmentId: enrolment.enrolmentId, quizId, submittedAt: null },
        select: { id: true },
      });
      outcome = { attemptId: open.id, created: false };
    }
    return { attempt: await this.getAttempt(outcome.attemptId), created: outcome.created };
  }

  /** S-QZ-03: resume an open attempt with saved answers; never the correct ones. */
  async getAttempt(attemptId: bigint): Promise<AttemptDto> {
    const attempt = await this.prisma.quizAttempt.findUniqueOrThrow({
      where: { id: attemptId },
      select: {
        ...attemptCoreSelect,
        quiz: { select: { title: true, shuffleOptions: true } },
        answers: { orderBy: { displayPosition: 'asc' }, select: answerDisplaySelect },
      },
    });
    if (attempt.submittedAt) throw this.alreadySubmitted();
    const questions = await Promise.all(
      attempt.answers.map(async (answer) => ({
        id: answer.questionId,
        number: answer.displayPosition,
        questionText: answer.question.questionText,
        imageUrl: await this.mediaUrls.viewUrl(answer.question.imageFile),
        // Only id, text and image: StudentQuizOptionDto has no isCorrect.
        options: await Promise.all(
          this.orderedOptions(answer, attempt.quiz.shuffleOptions, attempt.shuffleSeed).map(
            async (option) => ({
              id: option.id,
              optionText: option.optionText,
              imageUrl: await this.mediaUrls.viewUrl(option.imageFile),
            }),
          ),
        ),
        selectedOptionId: answer.selectedOptionId,
      })),
    );
    return toDto(AttemptDto, {
      id: attempt.id,
      quizId: attempt.quizId,
      quizTitle: attempt.quiz.title,
      attemptNumber: attempt.attemptNumber,
      startedAt: attempt.startedAt,
      deadlineAt: attempt.deadlineAt,
      remainingSeconds: remainingSeconds(attempt.deadlineAt, new Date()),
      passMarkPercent: attempt.passMarkPercent.toNumber(),
      answeredCount: attempt.answers.filter((answer) => answer.selectedOptionId !== null).length,
      questions,
    });
  }

  /** S-QZ-03 autosave. `null` clears the answer. */
  async saveAnswer(
    attemptId: bigint,
    questionId: bigint,
    dto: SaveAnswerDto,
  ): Promise<SavedAnswerDto> {
    const optionId = dto.selectedOptionId === null ? null : BigInt(dto.selectedOptionId);
    return this.prisma.$transaction(async (tx) => {
      const attempt = await this.lockAttempt(tx, attemptId);
      const now = new Date();
      if (attempt.submittedAt) throw this.alreadySubmitted();
      if (isPastDeadline(attempt.deadlineAt, now, ANSWER_GRACE_SECONDS)) {
        throw AppException.conflict(
          ErrorCode.QUIZ_ATTEMPT_EXPIRED,
          'Time is up for this attempt. Submit it to see your result.',
        );
      }
      const answer = await tx.quizAttemptAnswer.findUnique({
        where: { attemptId_questionId: { attemptId, questionId } },
        select: { questionId: true },
      });
      if (!answer) throw AppException.notFound('This question is not part of the attempt.');
      if (optionId !== null) {
        const option = await tx.quizOption.findFirst({
          where: { id: optionId, questionId },
          select: { id: true },
        });
        if (!option) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            'Choose one of the answer options.',
            [{ field: 'selectedOptionId', messages: ['Not an option of this question.'] }],
          );
        }
      }
      const saved = await tx.quizAttemptAnswer.update({
        where: { attemptId_questionId: { attemptId, questionId } },
        data: { selectedOptionId: optionId, answeredAt: optionId === null ? null : now },
        select: { questionId: true, selectedOptionId: true, answeredAt: true },
      });
      const answeredCount = await tx.quizAttemptAnswer.count({
        where: { attemptId, selectedOptionId: { not: null } },
      });
      return toDto(SavedAnswerDto, {
        ...saved,
        answeredCount,
        remainingSeconds: remainingSeconds(attempt.deadlineAt, now),
      });
    });
  }

  /**
   * S-QZ-04..08. Idempotent: submitting again returns the stored result.
   * Scoring, the attempt update and the course completion recompute happen
   * in one transaction, with the attempt row locked.
   */
  async submit(attemptId: bigint): Promise<AttemptResultDto> {
    return this.prisma.$transaction(async (tx) => {
      const attempt = await this.lockAttempt(tx, attemptId);
      if (attempt.submittedAt) return this.resultDto(tx, attempt);
      const submitted = await this.scoreAndClose(tx, attempt);
      return this.resultDto(tx, submitted);
    });
  }

  /** S-QZ-10: answers with the correct ones and explanations, after submission only. */
  async review(attemptId: bigint): Promise<AttemptReviewDto> {
    const attempt = await this.prisma.quizAttempt.findUniqueOrThrow({
      where: { id: attemptId },
      select: {
        ...attemptCoreSelect,
        quiz: { select: { shuffleOptions: true } },
        answers: { orderBy: { displayPosition: 'asc' }, select: answerDisplaySelect },
      },
    });
    if (!attempt.submittedAt) {
      throw AppException.conflict(
        ErrorCode.QUIZ_ATTEMPT_NOT_SUBMITTED,
        'Submit the attempt to see the correct answers.',
      );
    }
    const result = await this.resultDto(this.prisma, attempt);
    const questions = await Promise.all(
      attempt.answers.map(async (answer) => {
        const lesson = answer.question.reviewLesson;
        return {
          id: answer.questionId,
          number: answer.displayPosition,
          questionText: answer.question.questionText,
          imageUrl: await this.mediaUrls.viewUrl(answer.question.imageFile),
          options: await Promise.all(
            this.orderedOptions(answer, attempt.quiz.shuffleOptions, attempt.shuffleSeed).map(
              async (option) => ({
                id: option.id,
                optionText: option.optionText,
                imageUrl: await this.mediaUrls.viewUrl(option.imageFile),
                isCorrect: option.isCorrect,
                isSelected: option.id === answer.selectedOptionId,
              }),
            ),
          ),
          selectedOptionId: answer.selectedOptionId,
          isCorrect: answer.isCorrect === true,
          explanation: answer.question.explanation,
          reviewLesson:
            lesson && lesson.visibility === studentVisibleLessonWhere.visibility
              ? { id: lesson.id, title: lesson.title }
              : null,
        };
      }),
    );
    return toDto(AttemptReviewDto, { result, questions });
  }

  /** S-QZ-11: every attempt of this quiz, newest first. */
  async history(enrolment: EnrolmentContext, quizId: bigint): Promise<AttemptHistoryItemDto[]> {
    const attempts = await this.prisma.quizAttempt.findMany({
      where: { enrolmentId: enrolment.enrolmentId, quizId },
      orderBy: { attemptNumber: 'desc' },
      select: {
        id: true,
        attemptNumber: true,
        startedAt: true,
        submittedAt: true,
        scorePercent: true,
        passed: true,
      },
    });
    return toDtos(
      AttemptHistoryItemDto,
      attempts.map((attempt) => ({
        ...attempt,
        scorePercent: decimalToNumber(attempt.scorePercent),
        isOpen: attempt.submittedAt === null,
      })),
    );
  }

  private async startInTx(
    tx: PrismaTx,
    enrolment: EnrolmentContext,
    quizId: bigint,
  ): Promise<{ attemptId: bigint; created: boolean }> {
    const now = new Date();
    const open = await tx.quizAttempt.findFirst({
      where: { enrolmentId: enrolment.enrolmentId, quizId, submittedAt: null },
      select: { id: true },
    });
    if (open) {
      const locked = await this.lockAttempt(tx, open.id);
      if (!locked.submittedAt && !isPastDeadline(locked.deadlineAt, now)) {
        return { attemptId: open.id, created: false };
      }
      if (!locked.submittedAt) await this.scoreAndClose(tx, locked);
    }

    const quiz = await tx.quiz.findUniqueOrThrow({
      where: { id: quizId },
      select: { passMarkPercent: true, timeLimitSeconds: true, shuffleQuestions: true },
    });
    const questions = await tx.quizQuestion.findMany({
      where: { quizId },
      orderBy: { position: 'asc' },
      select: { id: true },
    });
    if (questions.length === 0) {
      throw AppException.conflict(ErrorCode.QUIZ_EMPTY, 'This quiz has no questions yet.');
    }
    const last = await tx.quizAttempt.aggregate({
      where: { enrolmentId: enrolment.enrolmentId, quizId },
      _max: { attemptNumber: true },
    });
    const seed = randomSeed();
    const attempt = await tx.quizAttempt.create({
      data: {
        enrolmentId: enrolment.enrolmentId,
        quizId,
        attemptNumber: (last._max.attemptNumber ?? 0) + 1,
        shuffleSeed: seed,
        startedAt: now,
        deadlineAt:
          quiz.timeLimitSeconds === null
            ? null
            : new Date(now.getTime() + quiz.timeLimitSeconds * 1000),
        passMarkPercent: quiz.passMarkPercent,
      },
      select: { id: true },
    });
    const order = quiz.shuffleQuestions ? shuffleSeeded(questions, seed) : questions;
    await tx.quizAttemptAnswer.createMany({
      data: order.map((question, index) => ({
        attemptId: attempt.id,
        quizId,
        questionId: question.id,
        displayPosition: index + 1,
      })),
    });
    return { attemptId: attempt.id, created: true };
  }

  /** Row lock serialising autosave, submit and auto-submit of one attempt. */
  private async lockAttempt(tx: PrismaTx, attemptId: bigint): Promise<AttemptCore> {
    await tx.$queryRaw`SELECT 1 FROM quiz_attempts WHERE attempt_id = ${attemptId} FOR UPDATE`;
    return tx.quizAttempt.findUniqueOrThrow({
      where: { id: attemptId },
      select: attemptCoreSelect,
    });
  }

  /** Grades every answer row (unanswered = wrong) and closes the attempt. */
  private async scoreAndClose(tx: PrismaTx, attempt: AttemptCore): Promise<AttemptCore> {
    const answers = await tx.quizAttemptAnswer.findMany({
      where: { attemptId: attempt.id },
      select: { questionId: true, selectedOption: { select: { isCorrect: true } } },
    });
    const graded = answers.map((answer) => ({
      questionId: answer.questionId,
      isCorrect: answer.selectedOption?.isCorrect === true,
    }));
    const score = scoreAttempt(graded, attempt.passMarkPercent.toNumber());
    const correctIds = graded.filter((a) => a.isCorrect).map((a) => a.questionId);
    await tx.quizAttemptAnswer.updateMany({
      where: { attemptId: attempt.id, questionId: { in: correctIds } },
      data: { isCorrect: true },
    });
    await tx.quizAttemptAnswer.updateMany({
      where: { attemptId: attempt.id, questionId: { notIn: correctIds } },
      data: { isCorrect: false },
    });
    const submitted = await tx.quizAttempt.update({
      where: { id: attempt.id },
      data: {
        submittedAt: new Date(),
        questionCount: score.questionCount,
        correctCount: score.correctCount,
        scorePercent: score.scorePercent,
        passed: score.passed,
      },
      select: attemptCoreSelect,
    });
    // A passed required quiz may complete the course (§8.2, DESIGN A23).
    await this.completion.recompute(attempt.enrolmentId, tx);
    return submitted;
  }

  private async resultDto(db: PrismaTx, attempt: AttemptCore): Promise<AttemptResultDto> {
    const enrolment = await db.enrolment.findUniqueOrThrow({
      where: { id: attempt.enrolmentId },
      select: { completedAt: true },
    });
    return toDto(AttemptResultDto, {
      attemptId: attempt.id,
      quizId: attempt.quizId,
      attemptNumber: attempt.attemptNumber,
      submittedAt: attempt.submittedAt,
      questionCount: attempt.questionCount,
      correctCount: attempt.correctCount,
      scorePercent: decimalToNumber(attempt.scorePercent),
      passMarkPercent: attempt.passMarkPercent.toNumber(),
      passed: attempt.passed,
      courseCompleted: enrolment.completedAt !== null,
      suggestedLessons: attempt.passed ? [] : await this.suggestedLessons(db, attempt.id),
    });
  }

  /**
   * S-QZ-08: lessons to revise, from wrongly answered questions in the order
   * shown: the question's review lesson, else the lesson of a practice quiz.
   * Only lessons students can open.
   */
  private async suggestedLessons(
    db: PrismaTx,
    attemptId: bigint,
  ): Promise<{ id: bigint; title: string }[]> {
    const wrong = await db.quizAttemptAnswer.findMany({
      where: { attemptId, isCorrect: false },
      orderBy: { displayPosition: 'asc' },
      select: {
        question: {
          select: {
            reviewLesson: { select: { id: true, title: true, visibility: true } },
            quiz: { select: { lesson: { select: { id: true, title: true, visibility: true } } } },
          },
        },
      },
    });
    const seen = new Map<bigint, { id: bigint; title: string }>();
    for (const answer of wrong) {
      const lesson = [answer.question.reviewLesson, answer.question.quiz.lesson].find(
        (candidate) => candidate?.visibility === studentVisibleLessonWhere.visibility,
      );
      if (lesson && !seen.has(lesson.id)) {
        seen.set(lesson.id, { id: lesson.id, title: lesson.title });
      }
    }
    return [...seen.values()];
  }

  private orderedOptions(answer: AnswerDisplayRow, shuffle: boolean, seed: number) {
    return orderOptions(answer.question.options, shuffle, seed, answer.questionId);
  }

  private alreadySubmitted(): AppException {
    return AppException.conflict(
      ErrorCode.QUIZ_ATTEMPT_ALREADY_SUBMITTED,
      'This attempt has already been submitted. Open its review to see your answers.',
    );
  }
}
