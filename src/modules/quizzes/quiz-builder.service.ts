import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { orderedIdsMatching, type ReorderDto } from '../../common/dto/reorder.dto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { CourseEditPolicy } from '../../common/guards/course-editable.guard';
import { decimalToNumber, toDto, toDtos } from '../../common/serialization/serialization';
import type { AppConfigService } from '../../config/config.module';
import type { Prisma } from '../../generated/prisma/client';
import { QuizStatus } from '../../generated/prisma/enums';
import {
  activeQuizQuestionWhere,
  REORDER_TEMP_POSITION_BASE,
} from '../../prisma/extensions/archivable-quiz-questions.extension';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { ImageUploadService } from '../media/images/image-upload.service';
import { MediaUrlService } from '../media/media-url.service';
import {
  type CreateQuizDto,
  type QuizOptionInputDto,
  type QuizQuestionInputDto,
  TutorQuizDto,
  TutorQuizQuestionDto,
  TutorQuizSummaryDto,
  type UpdateQuizDto,
  type UpdateQuizQuestionDto,
} from './dto/tutor-quiz.dto';
import { QuizPreviewDto } from './dto/student-quiz.dto';
import { validateQuizForPublish, type ValidatableQuestion } from './quiz-rules';

const questionSelect = {
  id: true,
  position: true,
  questionText: true,
  explanation: true,
  imageFile: { select: { storageKey: true } },
  reviewLesson: { select: { id: true, title: true } },
  _count: { select: { answers: true } },
  options: {
    orderBy: { position: 'asc' },
    select: {
      id: true,
      position: true,
      optionText: true,
      isCorrect: true,
      imageFile: { select: { storageKey: true } },
    },
  },
} satisfies Prisma.QuizQuestionSelect;

type QuestionRow = Prisma.QuizQuestionGetPayload<{ select: typeof questionSelect }>;

const quizSelect = {
  id: true,
  title: true,
  instructions: true,
  courseId: true,
  lessonId: true,
  status: true,
  isRequired: true,
  passMarkPercent: true,
  shuffleQuestions: true,
  shuffleOptions: true,
  timeLimitSeconds: true,
  updatedAt: true,
  _count: { select: { attempts: true } },
  questions: {
    where: activeQuizQuestionWhere,
    orderBy: { position: 'asc' },
    select: questionSelect,
  },
} satisfies Prisma.QuizSelect;

/** What a validation helper needs from a question row. */
function toValidatable(question: {
  questionText: string | null;
  imageFile: unknown;
  options: readonly { optionText: string | null; imageFile: unknown; isCorrect: boolean }[];
}): ValidatableQuestion {
  return {
    hasContent: Boolean(question.questionText?.trim()) || question.imageFile !== null,
    options: question.options.map((option) => ({
      isCorrect: option.isCorrect,
      hasContent: Boolean(option.optionText?.trim()) || option.imageFile !== null,
    })),
  };
}

/** Options as sent: exactly one must be correct (T-QZ-03). */
function assertOneCorrect(options: readonly QuizOptionInputDto[]): void {
  if (options.filter((option) => option.isCorrect).length !== 1) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      'Mark exactly one answer as correct.',
      [{ field: 'options', messages: ['Exactly one option must have isCorrect: true.'] }],
    );
  }
}

/**
 * Quiz builder for tutors (T-QZ-01..10). Routes are guarded by ownership
 * (404 for others' quizzes) and the course-edit rules; edits whose kind
 * depends on the fields sent are checked here with CourseEditPolicy.
 *
 * Published quizzes stay valid: any change that would break T-QZ-07 is
 * rejected (409 QUIZ_NOT_PUBLISHABLE) inside the same transaction.
 */
@Injectable()
export class QuizBuilderService {
  private readonly defaultPassMark: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly editPolicy: CourseEditPolicy,
    private readonly images: ImageUploadService,
    private readonly mediaUrls: MediaUrlService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.defaultPassMark = config.get('learning', { infer: true }).quizDefaultPassMark;
  }

  async listForCourse(courseId: bigint): Promise<TutorQuizSummaryDto[]> {
    const quizzes = await this.prisma.quiz.findMany({
      where: { OR: [{ courseId }, { lesson: { subunit: { unit: { courseId } } } }] },
      orderBy: [{ lessonId: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      select: {
        ...this.summarySelect,
      },
    });
    return toDtos(
      TutorQuizSummaryDto,
      quizzes.map((quiz) => this.summaryData(quiz)),
    );
  }

  /** Course-level quiz (end-of-series, can be required). */
  async createForCourse(courseId: bigint, dto: CreateQuizDto): Promise<TutorQuizDto> {
    const quiz = await this.prisma.quiz.create({
      data: { courseId, ...this.createData(dto), isRequired: dto.isRequired ?? false },
      select: { id: true },
    });
    return this.getQuiz(quiz.id);
  }

  /** Practice quiz attached to a lesson (T-QZ-10); never required. */
  async createForLesson(lessonId: bigint, dto: CreateQuizDto): Promise<TutorQuizDto> {
    if (dto.isRequired) throw this.practiceCannotBeRequired();
    const quiz = await this.prisma.quiz.create({
      data: { lessonId, ...this.createData(dto), isRequired: false },
      select: { id: true },
    });
    return this.getQuiz(quiz.id);
  }

  async getQuiz(quizId: bigint, db: PrismaTx = this.prisma): Promise<TutorQuizDto> {
    const quiz = await db.quiz.findUniqueOrThrow({ where: { id: quizId }, select: quizSelect });
    return toDto(TutorQuizDto, {
      ...this.summaryData({ ...quiz, questionCount: quiz.questions.length }),
      instructions: quiz.instructions,
      shuffleQuestions: quiz.shuffleQuestions,
      shuffleOptions: quiz.shuffleOptions,
      timeLimitSeconds: quiz.timeLimitSeconds,
      questions: await Promise.all(quiz.questions.map((question) => this.questionData(question))),
    });
  }

  /**
   * Title and instructions are text edits; pass mark, required flag, shuffle
   * and timer change how students are graded, so they are structural.
   */
  async updateQuiz(quizId: bigint, courseId: bigint, dto: UpdateQuizDto): Promise<TutorQuizDto> {
    const structural =
      dto.passMarkPercent !== undefined ||
      dto.isRequired !== undefined ||
      dto.shuffleQuestions !== undefined ||
      dto.shuffleOptions !== undefined ||
      dto.timeLimitSeconds !== undefined;
    return this.prisma.$transaction(async (tx) => {
      if (structural) await this.editPolicy.assertEditable(courseId, 'structure', tx);
      const quiz = await tx.quiz.findUniqueOrThrow({
        where: { id: quizId },
        select: { lessonId: true },
      });
      if (dto.isRequired && quiz.lessonId !== null) throw this.practiceCannotBeRequired();
      await tx.quiz.update({
        where: { id: quizId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.instructions !== undefined ? { instructions: dto.instructions } : {}),
          ...(dto.passMarkPercent !== undefined ? { passMarkPercent: dto.passMarkPercent } : {}),
          ...(dto.isRequired !== undefined ? { isRequired: dto.isRequired } : {}),
          ...(dto.shuffleQuestions !== undefined ? { shuffleQuestions: dto.shuffleQuestions } : {}),
          ...(dto.shuffleOptions !== undefined ? { shuffleOptions: dto.shuffleOptions } : {}),
          ...(dto.timeLimitSeconds !== undefined ? { timeLimitSeconds: dto.timeLimitSeconds } : {}),
        },
      });
      return this.getQuiz(quizId, tx);
    });
  }

  /** Only quizzes nobody has attempted can be deleted; otherwise unpublish them. */
  async deleteQuiz(quizId: bigint): Promise<void> {
    const attempts = await this.prisma.quizAttempt.count({ where: { quizId } });
    if (attempts > 0) {
      throw AppException.conflict(
        ErrorCode.QUIZ_HAS_ATTEMPTS,
        'Students have already taken this quiz, so it cannot be deleted. Unpublish it instead.',
      );
    }
    await this.prisma.quiz.delete({ where: { id: quizId } });
  }

  /** T-QZ-07: publish only a valid quiz; the problems are listed in `details`. */
  async publish(quizId: bigint): Promise<TutorQuizDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.assertPublishable(tx, quizId);
      await tx.quiz.update({ where: { id: quizId }, data: { status: QuizStatus.PUBLISHED } });
      return this.getQuiz(quizId, tx);
    });
  }

  /** Hides the quiz from students; open attempts can still be submitted. */
  async unpublish(quizId: bigint): Promise<TutorQuizDto> {
    await this.prisma.quiz.update({ where: { id: quizId }, data: { status: QuizStatus.DRAFT } });
    return this.getQuiz(quizId);
  }

  async addQuestion(
    quizId: bigint,
    courseId: bigint,
    dto: QuizQuestionInputDto,
  ): Promise<TutorQuizQuestionDto> {
    assertOneCorrect(dto.options);
    return this.prisma.$transaction(async (tx) => {
      const reviewLessonId = await this.resolveReviewLesson(tx, courseId, dto.reviewLessonId);
      const position = (await tx.quizQuestion.count({ where: { quizId } })) + 1;
      const question = await tx.quizQuestion.create({
        data: {
          quizId,
          position,
          questionText: dto.questionText,
          explanation: dto.explanation ?? null,
          reviewLessonId: reviewLessonId ?? null,
        },
        select: { id: true },
      });
      await this.createOptions(tx, question.id, dto.options);
      await this.assertStillPublishable(tx, quizId);
      return this.loadQuestion(tx, question.id);
    });
  }

  /**
   * Text fixes are text edits. Changing the options is structural, and is
   * only possible while nobody has answered the question: afterwards only
   * option texts can be corrected (ids, order and the correct answer stay),
   * so earlier attempts keep their meaning. Archive and re-create instead.
   */
  async updateQuestion(
    questionId: bigint,
    courseId: bigint,
    dto: UpdateQuizQuestionDto,
  ): Promise<TutorQuizQuestionDto> {
    if (dto.options) assertOneCorrect(dto.options);
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.quizQuestion.findFirstOrThrow({
        where: { id: questionId },
        select: {
          quizId: true,
          options: { orderBy: { position: 'asc' }, select: { id: true, isCorrect: true } },
          _count: { select: { answers: true } },
        },
      });
      const reviewLessonId =
        dto.reviewLessonId === undefined
          ? undefined
          : await this.resolveReviewLesson(tx, courseId, dto.reviewLessonId);

      await tx.quizQuestion.update({
        where: { id: questionId },
        data: {
          ...(dto.questionText !== undefined ? { questionText: dto.questionText } : {}),
          ...(dto.explanation !== undefined ? { explanation: dto.explanation } : {}),
          ...(reviewLessonId !== undefined ? { reviewLessonId } : {}),
        },
      });

      if (dto.options) {
        const sameShape =
          dto.options.length === current.options.length &&
          dto.options.every(
            (option, index) =>
              option.id !== undefined &&
              BigInt(option.id) === current.options[index]?.id &&
              option.isCorrect === current.options[index]?.isCorrect,
          );
        if (sameShape) {
          for (const option of dto.options) {
            await tx.quizOption.update({
              where: { id: BigInt(option.id as string) },
              data: { optionText: option.optionText },
            });
          }
        } else {
          if (current._count.answers > 0) {
            throw AppException.conflict(
              ErrorCode.QUIZ_QUESTION_LOCKED,
              'Students have already answered this question, so its answer options cannot be added, removed, reordered or changed. You can still fix their wording, or delete the question and add a new one.',
            );
          }
          await this.editPolicy.assertEditable(courseId, 'structure', tx);
          await tx.quizOption.deleteMany({ where: { questionId } });
          await this.createOptions(tx, questionId, dto.options);
        }
      }
      await this.assertStillPublishable(tx, current.quizId);
      return this.loadQuestion(tx, questionId);
    });
  }

  /**
   * Answered questions are archived (kept for attempt history, DESIGN A13),
   * others deleted. Remaining positions are closed up.
   */
  async deleteQuestion(questionId: bigint): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const question = await tx.quizQuestion.findFirstOrThrow({
        where: { id: questionId },
        select: { quizId: true, position: true, _count: { select: { answers: true } } },
      });
      if (question._count.answers > 0) {
        await tx.quizQuestion.archive(questionId);
      } else {
        await tx.quizQuestion.delete({ where: { id: questionId } });
      }
      const later = await tx.quizQuestion.findMany({
        where: { quizId: question.quizId, position: { gt: question.position } },
        orderBy: { position: 'asc' },
        select: { id: true, position: true },
      });
      for (const row of later) {
        await tx.quizQuestion.update({
          where: { id: row.id },
          data: { position: row.position - 1 },
        });
      }
      await this.assertStillPublishable(tx, question.quizId);
    });
  }

  /** One transaction: park every question on a temporary position, then write 1..n. */
  async reorderQuestions(quizId: bigint, dto: ReorderDto): Promise<TutorQuizDto> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.quizQuestion.findMany({ where: { quizId }, select: { id: true } });
      const ordered = orderedIdsMatching(
        dto,
        current.map((question) => question.id),
      );
      for (const [index, id] of ordered.entries()) {
        await tx.quizQuestion.update({
          where: { id },
          data: { position: REORDER_TEMP_POSITION_BASE + index + 1 },
        });
      }
      for (const [index, id] of ordered.entries()) {
        await tx.quizQuestion.update({ where: { id }, data: { position: index + 1 } });
      }
      return this.getQuiz(quizId, tx);
    });
  }

  /** T-QZ-04: question image (diagram); replaces the previous one. */
  async setQuestionImage(
    questionId: bigint,
    tutorId: bigint,
    file: Express.Multer.File | undefined,
  ): Promise<TutorQuizQuestionDto> {
    const stored = await this.images.store(tutorId, 'quizzes', file);
    let result: { question: TutorQuizQuestionDto; previousFileId: bigint | null };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const current = await tx.quizQuestion.findFirstOrThrow({
          where: { id: questionId },
          select: { imageFileId: true },
        });
        const fileId = await this.images.createRecord(tx, tutorId, stored);
        await tx.quizQuestion.update({ where: { id: questionId }, data: { imageFileId: fileId } });
        return {
          question: await this.loadQuestion(tx, questionId),
          previousFileId: current.imageFileId,
        };
      });
    } catch (error) {
      await this.images.discard(stored);
      throw error;
    }
    if (result.previousFileId !== null) await this.images.removeFiles([result.previousFileId]);
    return result.question;
  }

  async removeQuestionImage(questionId: bigint): Promise<TutorQuizQuestionDto> {
    const current = await this.prisma.quizQuestion.findFirstOrThrow({
      where: { id: questionId },
      select: { imageFileId: true, questionText: true },
    });
    if (current.imageFileId === null) return this.loadQuestion(this.prisma, questionId);
    if (!current.questionText?.trim()) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Add question text before removing the image: a question needs text or an image.',
      );
    }
    await this.prisma.quizQuestion.update({
      where: { id: questionId },
      data: { imageFileId: null },
    });
    await this.images.removeFiles([current.imageFileId]);
    return this.loadQuestion(this.prisma, questionId);
  }

  /** T-QZ-06: the quiz exactly as students see it, in stored order, without answers. */
  async preview(quizId: bigint): Promise<QuizPreviewDto> {
    const quiz = await this.prisma.quiz.findUniqueOrThrow({
      where: { id: quizId },
      select: quizSelect,
    });
    return toDto(QuizPreviewDto, {
      id: quiz.id,
      title: quiz.title,
      instructions: quiz.instructions,
      passMarkPercent: decimalToNumber(quiz.passMarkPercent),
      timeLimitSeconds: quiz.timeLimitSeconds,
      questions: await Promise.all(
        quiz.questions.map(async (question, index) => ({
          id: question.id,
          number: index + 1,
          questionText: question.questionText,
          imageUrl: await this.mediaUrls.viewUrl(question.imageFile),
          options: await Promise.all(
            question.options.map(async (option) => ({
              id: option.id,
              optionText: option.optionText,
              imageUrl: await this.mediaUrls.viewUrl(option.imageFile),
            })),
          ),
          selectedOptionId: null,
        })),
      ),
    });
  }

  /** Used by the CSV import after inserting rows. */
  async assertStillPublishable(tx: PrismaTx, quizId: bigint): Promise<void> {
    const quiz = await tx.quiz.findUniqueOrThrow({
      where: { id: quizId },
      select: { status: true },
    });
    if (quiz.status === QuizStatus.PUBLISHED) await this.assertPublishable(tx, quizId);
  }

  async createOptions(
    tx: PrismaTx,
    questionId: bigint,
    options: readonly { optionText: string; isCorrect: boolean }[],
  ): Promise<void> {
    await tx.quizOption.createMany({
      data: options.map((option, index) => ({
        questionId,
        position: index + 1,
        optionText: option.optionText,
        isCorrect: option.isCorrect,
      })),
    });
  }

  private async assertPublishable(tx: PrismaTx, quizId: bigint): Promise<void> {
    const questions = await tx.quizQuestion.findMany({
      where: { quizId },
      orderBy: { position: 'asc' },
      select: {
        questionText: true,
        imageFile: { select: { id: true } },
        options: {
          select: { optionText: true, isCorrect: true, imageFile: { select: { id: true } } },
        },
      },
    });
    const problems = validateQuizForPublish(questions.map(toValidatable));
    if (problems.length > 0) {
      throw AppException.conflict(
        ErrorCode.QUIZ_NOT_PUBLISHABLE,
        'This quiz is not ready to be published. Fix the listed problems, or unpublish the quiz while you edit it.',
        problems,
      );
    }
  }

  /** The review lesson must be in the same course (any visibility). */
  private async resolveReviewLesson(
    tx: PrismaTx,
    courseId: bigint,
    raw: string | null | undefined,
  ): Promise<bigint | null | undefined> {
    if (raw === undefined || raw === null) return raw;
    const lesson = await tx.lesson.findFirst({
      where: { id: BigInt(raw), subunit: { unit: { courseId } } },
      select: { id: true },
    });
    if (!lesson) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Choose a lesson from this course.',
        [{ field: 'reviewLessonId', messages: ['Unknown lesson.'] }],
      );
    }
    return lesson.id;
  }

  private async loadQuestion(db: PrismaTx, questionId: bigint): Promise<TutorQuizQuestionDto> {
    const question = await db.quizQuestion.findFirstOrThrow({
      where: { id: questionId },
      select: questionSelect,
    });
    return toDto(TutorQuizQuestionDto, await this.questionData(question));
  }

  private async questionData(question: QuestionRow) {
    return {
      id: question.id,
      position: question.position,
      questionText: question.questionText,
      imageUrl: await this.mediaUrls.viewUrl(question.imageFile),
      explanation: question.explanation,
      reviewLesson: question.reviewLesson,
      answerCount: question._count.answers,
      options: await Promise.all(
        question.options.map(async (option) => ({
          id: option.id,
          position: option.position,
          optionText: option.optionText,
          isCorrect: option.isCorrect,
          imageUrl: await this.mediaUrls.viewUrl(option.imageFile),
        })),
      ),
    };
  }

  private get summarySelect() {
    return {
      id: true,
      title: true,
      courseId: true,
      lessonId: true,
      status: true,
      isRequired: true,
      passMarkPercent: true,
      updatedAt: true,
      _count: {
        select: { attempts: true, questions: { where: activeQuizQuestionWhere } },
      },
    } satisfies Prisma.QuizSelect;
  }

  private summaryData(quiz: {
    id: bigint;
    title: string;
    courseId: bigint | null;
    lessonId: bigint | null;
    status: QuizStatus;
    isRequired: boolean;
    passMarkPercent: { toNumber(): number };
    updatedAt: Date;
    _count: { attempts: number; questions?: number };
    questionCount?: number;
  }) {
    return {
      id: quiz.id,
      title: quiz.title,
      courseId: quiz.courseId,
      lessonId: quiz.lessonId,
      status: quiz.status,
      isRequired: quiz.isRequired,
      passMarkPercent: quiz.passMarkPercent.toNumber(),
      questionCount: quiz.questionCount ?? quiz._count.questions ?? 0,
      attemptCount: quiz._count.attempts,
      updatedAt: quiz.updatedAt,
    };
  }

  private createData(dto: CreateQuizDto) {
    return {
      title: dto.title,
      instructions: dto.instructions ?? null,
      passMarkPercent: dto.passMarkPercent ?? this.defaultPassMark,
      shuffleQuestions: dto.shuffleQuestions ?? false,
      shuffleOptions: dto.shuffleOptions ?? false,
      timeLimitSeconds: dto.timeLimitSeconds ?? null,
    };
  }

  private practiceCannotBeRequired(): AppException {
    return AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      'Only course quizzes can be required. Lesson quizzes are for practice.',
      [{ field: 'isRequired', messages: ['Practice quizzes cannot be required.'] }],
    );
  }
}
