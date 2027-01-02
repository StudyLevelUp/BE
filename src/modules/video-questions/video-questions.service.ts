import { Injectable } from '@nestjs/common';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto } from '../../common/serialization/serialization';
import { VideoStatus } from '../../generated/prisma/enums';
import type { PrismaTx } from '../../prisma/prisma.client';
import { isUniqueViolation } from '../../prisma/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import {
  LessonVideoQuestionsDto,
  type VideoQuestionInputDto,
  type VideoQuestionOptionInputDto,
  VideoQuestionResultDto,
} from './dto/video-question.dto';
import {
  isShownToStudents,
  studentVideoQuestionSelect,
  videoQuestionResult,
} from './video-question-view';

/** At most this many questions in one video. */
const MAX_QUESTIONS = 50;

interface ReadyVideo {
  id: bigint;
  durationSeconds: number;
}

/**
 * Questions inside a lesson's video. They belong to the lesson, so they stay
 * when the tutor uploads a better video; their times then need a check before
 * students see them again. Answers do not count for the course score.
 */
@Injectable()
export class VideoQuestionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(lessonId: bigint, db: PrismaTx = this.prisma): Promise<LessonVideoQuestionsDto> {
    const lesson = await db.lesson.findUnique({
      where: { id: lessonId },
      select: {
        videoId: true,
        videoQuestions: {
          orderBy: { startSeconds: 'asc' },
          include: {
            options: {
              orderBy: { position: 'asc' },
              include: { _count: { select: { chosenIn: true } } },
            },
          },
        },
      },
    });
    if (!lesson) throw AppException.notFound('This lesson does not exist.');
    return toDto(LessonVideoQuestionsDto, {
      lessonId,
      questions: lesson.videoQuestions.map(({ options, videoId, ...question }) => ({
        ...question,
        options,
        needsTimeCheck: videoId === null || videoId !== lesson.videoId,
        answerCount: options.reduce((sum, option) => sum + option._count.chosenIn, 0),
        correctCount: options.find((option) => option.isCorrect)?._count.chosenIn ?? 0,
      })),
    });
  }

  async create(lessonId: bigint, dto: VideoQuestionInputDto): Promise<LessonVideoQuestionsDto> {
    this.assertOneCorrect(dto.options);
    return this.write(async (tx) => {
      const video = await this.readyVideo(tx, lessonId);
      this.assertWithinVideo(video, dto.startSeconds);
      if ((await tx.videoQuestion.count({ where: { lessonId } })) >= MAX_QUESTIONS) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          `A video can have at most ${MAX_QUESTIONS} questions.`,
        );
      }
      await tx.videoQuestion.create({
        data: {
          lessonId,
          videoId: video.id,
          startSeconds: dto.startSeconds,
          questionText: dto.questionText,
          explanation: dto.explanation ?? null,
          options: {
            create: dto.options.map(({ optionText, isCorrect }, index) => ({
              position: index + 1,
              optionText,
              isCorrect,
            })),
          },
        },
      });
      return this.list(lessonId, tx);
    });
  }

  /**
   * Saves the whole question. Answers that keep their id keep the students
   * who chose them; removing one removes those students' answers.
   */
  async update(
    lessonId: bigint,
    questionId: bigint,
    dto: VideoQuestionInputDto,
  ): Promise<LessonVideoQuestionsDto> {
    this.assertOneCorrect(dto.options);
    return this.write(async (tx) => {
      const question = await tx.videoQuestion.findFirst({
        where: { id: questionId, lessonId },
        select: { options: { select: { id: true } } },
      });
      if (!question) throw this.missing();
      const video = await this.readyVideo(tx, lessonId);
      this.assertWithinVideo(video, dto.startSeconds);

      const known = new Set(question.options.map((option) => option.id));
      const kept = dto.options.flatMap((option) => (option.id ? [BigInt(option.id)] : []));
      if (new Set(kept).size !== kept.length || kept.some((id) => !known.has(id))) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          'An answer does not belong to this question. Reload the page and try again.',
          [{ field: 'options', messages: ['Unknown answer.'] }],
        );
      }

      await tx.videoQuestion.update({
        where: { id: questionId },
        data: {
          videoId: video.id,
          startSeconds: dto.startSeconds,
          questionText: dto.questionText,
          explanation: dto.explanation ?? null,
        },
      });
      await tx.videoQuestionOption.deleteMany({ where: { questionId, id: { notIn: kept } } });
      // Only one may be correct at any moment (unique index), so clear it first.
      await tx.videoQuestionOption.updateMany({
        where: { questionId },
        data: { isCorrect: false },
      });
      for (const [index, { id, optionText, isCorrect }] of dto.options.entries()) {
        const data = { position: index + 1, optionText, isCorrect };
        if (id) await tx.videoQuestionOption.update({ where: { id: BigInt(id) }, data });
        else await tx.videoQuestionOption.create({ data: { questionId, ...data } });
      }
      return this.list(lessonId, tx);
    });
  }

  async remove(lessonId: bigint, questionId: bigint): Promise<LessonVideoQuestionsDto> {
    const { count } = await this.prisma.videoQuestion.deleteMany({
      where: { id: questionId, lessonId },
    });
    if (count === 0) throw this.missing();
    return this.list(lessonId);
  }

  /**
   * The tutor looked at the times after changing the video. Questions past the
   * end of the new video keep asking for a new time.
   */
  async confirmTimes(lessonId: bigint): Promise<LessonVideoQuestionsDto> {
    return this.write(async (tx) => {
      const video = await this.readyVideo(tx, lessonId);
      await tx.videoQuestion.updateMany({
        where: { lessonId, startSeconds: { lt: video.durationSeconds } },
        data: { videoId: video.id },
      });
      return this.list(lessonId, tx);
    });
  }

  /** The first answer counts; sending another one returns the same result. */
  async answer(
    enrolment: EnrolmentContext,
    lessonId: bigint,
    questionId: bigint,
    optionId: bigint,
  ): Promise<VideoQuestionResultDto> {
    const { enrolmentId } = enrolment;
    const load = async () => {
      const row = await this.prisma.videoQuestion.findFirst({
        where: { id: questionId, lessonId },
        select: {
          ...studentVideoQuestionSelect(enrolmentId),
          lesson: { select: { video: { select: { id: true, durationSeconds: true } } } },
        },
      });
      if (!row || !isShownToStudents(row, row.lesson.video)) throw this.missing();
      return row;
    };

    let row = await load();
    if (!videoQuestionResult(row)) {
      if (!row.options.some((option) => option.id === optionId)) {
        throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, 'Choose one of the answers.', [
          { field: 'optionId', messages: ['Not an answer of this question.'] },
        ]);
      }
      await this.prisma.videoQuestionAnswer.createMany({
        data: [{ questionId, enrolmentId, optionId }],
        skipDuplicates: true,
      });
      row = await load();
    }
    const result = videoQuestionResult(row);
    if (!result) throw this.missing();
    return toDto(VideoQuestionResultDto, result);
  }

  // -------------------------------------------------------------------------

  private async write(
    run: (tx: PrismaTx) => Promise<LessonVideoQuestionsDto>,
  ): Promise<LessonVideoQuestionsDto> {
    try {
      return await this.prisma.$transaction(run);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw AppException.conflict(
          ErrorCode.VIDEO_QUESTION_TIME_TAKEN,
          'Another question already stops the video at this time. Choose a different time.',
        );
      }
      throw error;
    }
  }

  private missing(): AppException {
    return AppException.notFound('This question does not exist.');
  }

  private async readyVideo(tx: PrismaTx, lessonId: bigint): Promise<ReadyVideo> {
    const { video } = await tx.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      select: { video: { select: { id: true, status: true, durationSeconds: true } } },
    });
    if (video?.status !== VideoStatus.READY || video.durationSeconds === null) {
      throw AppException.conflict(
        ErrorCode.VIDEO_NOT_READY,
        'Questions can be added once the video has finished processing.',
      );
    }
    return { id: video.id, durationSeconds: video.durationSeconds };
  }

  private assertWithinVideo(video: ReadyVideo, startSeconds: number): void {
    if (startSeconds < video.durationSeconds) return;
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      'The question must come before the end of the video.',
      [
        {
          field: 'startSeconds',
          messages: [`Must be less than the video length (${video.durationSeconds} seconds).`],
        },
      ],
    );
  }

  private assertOneCorrect(options: VideoQuestionOptionInputDto[]): void {
    if (options.filter((option) => option.isCorrect).length === 1) return;
    throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, 'Mark one answer as right.', [
      { field: 'options', messages: ['Exactly one answer must be correct.'] },
    ]);
  }
}
