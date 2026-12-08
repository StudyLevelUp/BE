import { Injectable } from '@nestjs/common';
import type { ReorderDto } from '../../common/dto/reorder.dto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto, toDtos } from '../../common/serialization/serialization';
import type { Prisma } from '../../generated/prisma/client';
import { closeGap, nextPosition, reorder } from '../../prisma/ordered-lists';
import type { PrismaTx } from '../../prisma/prisma.client';
import { isUniqueViolation } from '../../prisma/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { assertSyllabusSubunit } from '../curriculum/syllabus-tags';
import { ImageUploadService } from '../media/images/image-upload.service';
import { MediaUrlService } from '../media/media-url.service';
import { syllabusSubunitLabelSelect } from '../subjects/syllabus-labels';
import {
  type CreatePastPaperQuestionDto,
  LessonPastPaperQuestionsDto,
  TutorPastPaperQuestionDto,
  type UpdatePastPaperQuestionDto,
} from './dto/past-paper-question.dto';

/** At most this many past-paper questions per lesson. */
const MAX_QUESTIONS_PER_LESSON = 200;

const questionSelect = {
  id: true,
  lessonId: true,
  position: true,
  paperYear: true,
  questionNumber: true,
  questionText: true,
  imageFile: { select: { storageKey: true } },
  syllabusSubunit: { select: syllabusSubunitLabelSelect },
  chapter: { select: { id: true, startSeconds: true, title: true } },
} satisfies Prisma.PastPaperQuestionSelect;

type QuestionRow = Prisma.PastPaperQuestionGetPayload<{ select: typeof questionSelect }>;

/** Fields checked against the lesson and the other questions. */
interface QuestionFacts {
  paperYear?: number;
  questionNumber?: number;
  syllabusSubunitId?: number | null;
  chapterId?: bigint | null;
}

function alreadyExists(): AppException {
  return AppException.conflict(
    ErrorCode.PAST_PAPER_QUESTION_EXISTS,
    'This lesson already has that question from that year.',
  );
}

function chapterTaken(): AppException {
  return AppException.conflict(
    ErrorCode.CHAPTER_ALREADY_LINKED,
    'That chapter is already linked to another past-paper question.',
  );
}

/** Maps unique violations that slipped past the checks (concurrent edits). */
function mapUniqueViolation(error: unknown): unknown {
  if (isUniqueViolation(error, 'chapter_id') || isUniqueViolation(error, 'chapterId')) {
    return chapterTaken();
  }
  if (isUniqueViolation(error, 'position')) {
    return AppException.conflict(
      ErrorCode.CONFLICT,
      'The list changed meanwhile. Please try again.',
    );
  }
  if (isUniqueViolation(error)) return alreadyExists();
  return error;
}

/**
 * Past-paper questions of a lesson (T-PPQ-01..04): year, number, text and/or
 * an image, a syllabus tag and an optional link to the chapter of the
 * lesson video where it is solved.
 */
@Injectable()
export class PastPaperQuestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImageUploadService,
    private readonly mediaUrls: MediaUrlService,
  ) {}

  async list(lessonId: bigint, db: PrismaTx = this.prisma): Promise<LessonPastPaperQuestionsDto> {
    const lesson = await db.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      select: {
        id: true,
        ppqDisplayMode: true,
        subunit: { select: { unit: { select: { course: { select: { ppqDisplayMode: true } } } } } },
        pastPaperQuestions: { orderBy: { position: 'asc' }, select: questionSelect },
      },
    });
    return toDto(LessonPastPaperQuestionsDto, {
      lessonId: lesson.id,
      displayMode: lesson.ppqDisplayMode ?? lesson.subunit.unit.course.ppqDisplayMode,
      questions: await this.toQuestionDtos(lesson.pastPaperQuestions),
    });
  }

  async create(
    lessonId: bigint,
    tutorId: bigint,
    dto: CreatePastPaperQuestionDto,
    file: Express.Multer.File | undefined,
  ): Promise<LessonPastPaperQuestionsDto> {
    if (!dto.questionText && !file) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Add the question text, an image of the question, or both.',
        [{ field: 'questionText', messages: ['Required when no image is uploaded.'] }],
      );
    }
    const facts: QuestionFacts = {
      paperYear: dto.paperYear,
      questionNumber: dto.questionNumber,
      syllabusSubunitId: dto.syllabusSubunitId ?? null,
      chapterId: dto.chapterId !== undefined ? BigInt(dto.chapterId) : null,
    };
    const insert = async (tx: PrismaTx, imageFileId: bigint | null) => {
      if ((await tx.pastPaperQuestion.count({ where: { lessonId } })) >= MAX_QUESTIONS_PER_LESSON) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          `A lesson can have at most ${MAX_QUESTIONS_PER_LESSON} past-paper questions.`,
        );
      }
      await this.assertFacts(tx, lessonId, null, facts);
      await tx.pastPaperQuestion.create({
        data: {
          lessonId,
          paperYear: dto.paperYear,
          questionNumber: dto.questionNumber,
          questionText: dto.questionText ?? null,
          syllabusSubunitId: facts.syllabusSubunitId ?? null,
          chapterId: facts.chapterId ?? null,
          imageFileId,
          position: await nextPosition(tx, 'pastPaperQuestions', lessonId),
        },
      });
      return this.list(lessonId, tx);
    };
    try {
      if (!file) return await this.prisma.$transaction((tx) => insert(tx, null));
      const stored = await this.images.store(tutorId, 'past-papers', file);
      return await this.images.commitStoredFile(tutorId, stored, async (tx, fileId) => ({
        value: await insert(tx, fileId),
        replacedFileId: null,
      }));
    } catch (error) {
      throw mapUniqueViolation(error);
    }
  }

  async update(
    ppqId: bigint,
    dto: UpdatePastPaperQuestionDto,
  ): Promise<LessonPastPaperQuestionsDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const current = await tx.pastPaperQuestion.findUniqueOrThrow({
          where: { id: ppqId },
          select: { lessonId: true, paperYear: true, questionNumber: true, imageFileId: true },
        });
        if (dto.questionText === null && current.imageFileId === null) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            'Upload an image before removing the text: a question needs text or an image.',
          );
        }
        const chapterId =
          dto.chapterId === undefined
            ? undefined
            : dto.chapterId === null
              ? null
              : BigInt(dto.chapterId);
        await this.assertFacts(tx, current.lessonId, ppqId, {
          // Year and number are checked together, so take the stored value of the one not sent.
          ...(dto.paperYear !== undefined || dto.questionNumber !== undefined
            ? {
                paperYear: dto.paperYear ?? current.paperYear,
                questionNumber: dto.questionNumber ?? current.questionNumber,
              }
            : {}),
          ...(dto.syllabusSubunitId !== undefined
            ? { syllabusSubunitId: dto.syllabusSubunitId }
            : {}),
          ...(chapterId !== undefined ? { chapterId } : {}),
        });
        await tx.pastPaperQuestion.update({
          where: { id: ppqId },
          data: {
            ...(dto.paperYear !== undefined ? { paperYear: dto.paperYear } : {}),
            ...(dto.questionNumber !== undefined ? { questionNumber: dto.questionNumber } : {}),
            ...(dto.questionText !== undefined ? { questionText: dto.questionText } : {}),
            ...(dto.syllabusSubunitId !== undefined
              ? { syllabusSubunitId: dto.syllabusSubunitId }
              : {}),
            ...(chapterId !== undefined ? { chapterId } : {}),
          },
        });
        return this.list(current.lessonId, tx);
      });
    } catch (error) {
      throw mapUniqueViolation(error);
    }
  }

  async setImage(
    ppqId: bigint,
    tutorId: bigint,
    file: Express.Multer.File | undefined,
  ): Promise<LessonPastPaperQuestionsDto> {
    const stored = await this.images.store(tutorId, 'past-papers', file);
    return this.images.commitStoredFile(tutorId, stored, async (tx, fileId) => {
      const current = await tx.pastPaperQuestion.findUniqueOrThrow({
        where: { id: ppqId },
        select: { lessonId: true, imageFileId: true },
      });
      await tx.pastPaperQuestion.update({ where: { id: ppqId }, data: { imageFileId: fileId } });
      return { value: await this.list(current.lessonId, tx), replacedFileId: current.imageFileId };
    });
  }

  async removeImage(ppqId: bigint): Promise<LessonPastPaperQuestionsDto> {
    const current = await this.prisma.pastPaperQuestion.findUniqueOrThrow({
      where: { id: ppqId },
      select: { lessonId: true, imageFileId: true, questionText: true },
    });
    if (current.imageFileId === null) return this.list(current.lessonId);
    if (!current.questionText?.trim()) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Add the question text before removing the image: a question needs text or an image.',
      );
    }
    await this.prisma.pastPaperQuestion.update({
      where: { id: ppqId },
      data: { imageFileId: null },
    });
    await this.images.removeFiles([current.imageFileId]);
    return this.list(current.lessonId);
  }

  /** Problem reports about the question are deleted with it (ON DELETE CASCADE). */
  async remove(ppqId: bigint): Promise<LessonPastPaperQuestionsDto> {
    const { result, imageFileId } = await this.prisma.$transaction(async (tx) => {
      const deleted = await tx.pastPaperQuestion.delete({
        where: { id: ppqId },
        select: { lessonId: true, position: true, imageFileId: true },
      });
      await closeGap(tx, 'pastPaperQuestions', deleted.lessonId, deleted.position);
      return { result: await this.list(deleted.lessonId, tx), imageFileId: deleted.imageFileId };
    });
    if (imageFileId !== null) await this.images.removeFiles([imageFileId]);
    return result;
  }

  /** T-PPQ-04. */
  async reorder(lessonId: bigint, dto: ReorderDto): Promise<LessonPastPaperQuestionsDto> {
    return this.prisma.$transaction(async (tx) => {
      await reorder(tx, 'pastPaperQuestions', lessonId, dto);
      return this.list(lessonId, tx);
    });
  }

  /**
   * Year not in the future, a syllabus tag of the course subject, a chapter
   * of this lesson's video that no other question links to, and no other
   * question with the same year and number in the lesson.
   */
  private async assertFacts(
    tx: PrismaTx,
    lessonId: bigint,
    ppqId: bigint | null,
    facts: QuestionFacts,
  ): Promise<void> {
    const currentYear = new Date().getFullYear();
    if (facts.paperYear !== undefined && facts.paperYear > currentYear) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'The paper year cannot be in the future.',
        [{ field: 'paperYear', messages: [`Must be ${currentYear} or earlier.`] }],
      );
    }
    const lesson = await tx.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      select: { videoId: true, subunit: { select: { unit: { select: { courseId: true } } } } },
    });
    if (facts.syllabusSubunitId !== undefined && facts.syllabusSubunitId !== null) {
      await assertSyllabusSubunit(tx, lesson.subunit.unit.courseId, facts.syllabusSubunitId);
    }
    if (facts.chapterId !== undefined && facts.chapterId !== null) {
      const chapter = await tx.videoChapter.findUnique({
        where: { id: facts.chapterId },
        select: { videoId: true, pastPaperQuestion: { select: { id: true } } },
      });
      if (!chapter || lesson.videoId === null || chapter.videoId !== lesson.videoId) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          'Choose a chapter of this lesson’s video.',
          [{ field: 'chapterId', messages: ['Not a chapter of this lesson’s video.'] }],
        );
      }
      if (chapter.pastPaperQuestion && chapter.pastPaperQuestion.id !== ppqId) throw chapterTaken();
    }
    if (facts.paperYear !== undefined && facts.questionNumber !== undefined) {
      const duplicate = await tx.pastPaperQuestion.count({
        where: {
          lessonId,
          paperYear: facts.paperYear,
          questionNumber: facts.questionNumber,
          ...(ppqId !== null ? { id: { not: ppqId } } : {}),
        },
      });
      if (duplicate > 0) throw alreadyExists();
    }
  }

  private async toQuestionDtos(rows: readonly QuestionRow[]): Promise<TutorPastPaperQuestionDto[]> {
    return toDtos(
      TutorPastPaperQuestionDto,
      await Promise.all(
        rows.map(async ({ imageFile, ...row }) => ({
          ...row,
          imageUrl: await this.mediaUrls.viewUrl(imageFile),
        })),
      ),
    );
  }
}
