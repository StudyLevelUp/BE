import { Injectable } from '@nestjs/common';
import type { ReorderDto } from '../../common/dto/reorder.dto';
import { CourseEditPolicy } from '../../common/guards/course-editable.guard';
import { toDto } from '../../common/serialization/serialization';
import type { Prisma } from '../../generated/prisma/client';
import { VideoStatus } from '../../generated/prisma/enums';
import { closeGap, nextPosition, reorder } from '../../prisma/ordered-lists';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  assertNoQuizAttempts,
  collectScopeMedia,
  type ContentScope,
} from '../courses/content-scope';
import type { VideoStatusDto } from '../media/dto/video.dto';
import { MediaFilesService } from '../media/media-files.service';
import { MediaUrlService } from '../media/media-url.service';
import { VideoLibraryService } from '../media/video/video-library.service';
import {
  syllabusSubunitLabelSelect,
  syllabusUnitLabel,
  syllabusUnitLabelSelect,
} from '../subjects/syllabus-labels';
import {
  type CreateLessonDto,
  type CreateSubunitDto,
  type CreateUnitDto,
  CurriculumDto,
  TutorLessonDto,
  type UpdateLessonDto,
  type UpdateSubunitDto,
  type UpdateUnitDto,
} from './dto/curriculum.dto';
import { assertSyllabusSubunit, assertSyllabusUnit } from './syllabus-tags';

const lessonDetailSelect = {
  id: true,
  subunitId: true,
  title: true,
  description: true,
  position: true,
  visibility: true,
  isFreePreview: true,
  ppqDisplayMode: true,
  videoId: true,
  video: { select: { _count: { select: { chapters: true } } } },
  subunit: { select: { unit: { select: { course: { select: { ppqDisplayMode: true } } } } } },
  attachments: {
    orderBy: { position: 'asc' },
    select: {
      id: true,
      displayName: true,
      kind: true,
      position: true,
      file: { select: { storageKey: true, originalFilename: true, sizeBytes: true } },
    },
  },
  _count: { select: { pastPaperQuestions: true } },
} satisfies Prisma.LessonSelect;

/**
 * Course structure for tutors (T-STR-01..07): units, subunits and lessons,
 * reordering (one endpoint per list, one transaction, T-STR-04), syllabus
 * tagging (T-STR-05), lesson visibility (T-STR-06), free preview (T-STR-07)
 * and the lesson's video. Ownership and the edit rules for the course
 * status are enforced by the route guards (DESIGN A7, A42).
 */
@Injectable()
export class CurriculumService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly editPolicy: CourseEditPolicy,
    private readonly files: MediaFilesService,
    private readonly mediaUrls: MediaUrlService,
    private readonly videos: VideoLibraryService,
  ) {}

  async tree(courseId: bigint, db: PrismaTx = this.prisma): Promise<CurriculumDto> {
    const units = await db.courseUnit.findMany({
      where: { courseId },
      orderBy: { position: 'asc' },
      select: {
        id: true,
        title: true,
        position: true,
        syllabusUnit: { select: syllabusUnitLabelSelect },
        subunits: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            title: true,
            position: true,
            syllabusSubunit: { select: syllabusSubunitLabelSelect },
            lessons: {
              orderBy: { position: 'asc' },
              select: {
                id: true,
                title: true,
                position: true,
                visibility: true,
                isFreePreview: true,
                ppqDisplayMode: true,
                videoId: true,
                video: { select: { status: true, durationSeconds: true } },
                _count: {
                  select: {
                    attachments: true,
                    pastPaperQuestions: true,
                    quizzes: true,
                    videoQuestions: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    return toDto(CurriculumDto, {
      courseId,
      units: units.map((unit) => ({
        ...unit,
        syllabusUnit: syllabusUnitLabel(unit.syllabusUnit),
        subunits: unit.subunits.map((subunit) => ({
          ...subunit,
          lessons: subunit.lessons.map(({ video, _count, ...lesson }) => ({
            ...lesson,
            videoStatus: video?.status ?? null,
            durationSeconds: video?.status === VideoStatus.READY ? video.durationSeconds : null,
            attachmentCount: _count.attachments,
            pastPaperQuestionCount: _count.pastPaperQuestions,
            quizCount: _count.quizzes,
            videoQuestionCount: _count.videoQuestions,
          })),
        })),
      })),
    });
  }

  // Units (T-STR-01)

  async createUnit(courseId: bigint, dto: CreateUnitDto): Promise<CurriculumDto> {
    return this.prisma.$transaction(async (tx) => {
      if (dto.syllabusUnitId) await assertSyllabusUnit(tx, courseId, dto.syllabusUnitId);
      await tx.courseUnit.create({
        data: {
          courseId,
          title: dto.title,
          syllabusUnitId: dto.syllabusUnitId ?? null,
          position: await nextPosition(tx, 'courseUnits', courseId),
        },
      });
      return this.tree(courseId, tx);
    });
  }

  async updateUnit(unitId: bigint, courseId: bigint, dto: UpdateUnitDto): Promise<CurriculumDto> {
    return this.prisma.$transaction(async (tx) => {
      if (dto.syllabusUnitId) await assertSyllabusUnit(tx, courseId, dto.syllabusUnitId);
      await tx.courseUnit.update({
        where: { id: unitId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.syllabusUnitId !== undefined ? { syllabusUnitId: dto.syllabusUnitId } : {}),
        },
      });
      return this.tree(courseId, tx);
    });
  }

  async deleteUnit(unitId: bigint, courseId: bigint): Promise<CurriculumDto> {
    return this.deleteScope({ unitId }, courseId, async (tx) => {
      const unit = await tx.courseUnit.delete({
        where: { id: unitId },
        select: { position: true },
      });
      await closeGap(tx, 'courseUnits', courseId, unit.position);
    });
  }

  async reorderUnits(courseId: bigint, dto: ReorderDto): Promise<CurriculumDto> {
    return this.prisma.$transaction(async (tx) => {
      await reorder(tx, 'courseUnits', courseId, dto);
      return this.tree(courseId, tx);
    });
  }

  // Subunits (T-STR-02)

  async createSubunit(
    unitId: bigint,
    courseId: bigint,
    dto: CreateSubunitDto,
  ): Promise<CurriculumDto> {
    return this.prisma.$transaction(async (tx) => {
      if (dto.syllabusSubunitId)
        await this.assertSubunitTag(tx, courseId, unitId, dto.syllabusSubunitId);
      await tx.courseSubunit.create({
        data: {
          unitId,
          title: dto.title,
          syllabusSubunitId: dto.syllabusSubunitId ?? null,
          position: await nextPosition(tx, 'courseSubunits', unitId),
        },
      });
      return this.tree(courseId, tx);
    });
  }

  async updateSubunit(
    subunitId: bigint,
    courseId: bigint,
    dto: UpdateSubunitDto,
  ): Promise<CurriculumDto> {
    return this.prisma.$transaction(async (tx) => {
      if (dto.syllabusSubunitId) {
        const { unitId } = await tx.courseSubunit.findUniqueOrThrow({
          where: { id: subunitId },
          select: { unitId: true },
        });
        await this.assertSubunitTag(tx, courseId, unitId, dto.syllabusSubunitId);
      }
      await tx.courseSubunit.update({
        where: { id: subunitId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.syllabusSubunitId !== undefined
            ? { syllabusSubunitId: dto.syllabusSubunitId }
            : {}),
        },
      });
      return this.tree(courseId, tx);
    });
  }

  async deleteSubunit(subunitId: bigint, courseId: bigint): Promise<CurriculumDto> {
    return this.deleteScope({ subunitId }, courseId, async (tx) => {
      const subunit = await tx.courseSubunit.delete({
        where: { id: subunitId },
        select: { unitId: true, position: true },
      });
      await closeGap(tx, 'courseSubunits', subunit.unitId, subunit.position);
    });
  }

  async reorderSubunits(unitId: bigint, courseId: bigint, dto: ReorderDto): Promise<CurriculumDto> {
    return this.prisma.$transaction(async (tx) => {
      await reorder(tx, 'courseSubunits', unitId, dto);
      return this.tree(courseId, tx);
    });
  }

  // Lessons (T-STR-03, T-STR-06, T-STR-07)

  async createLesson(subunitId: bigint, dto: CreateLessonDto): Promise<TutorLessonDto> {
    return this.prisma.$transaction(async (tx) => {
      const lesson = await tx.lesson.create({
        data: {
          subunitId,
          title: dto.title,
          description: dto.description ?? null,
          ...(dto.visibility ? { visibility: dto.visibility } : {}),
          isFreePreview: dto.isFreePreview ?? false,
          ppqDisplayMode: dto.ppqDisplayMode ?? null,
          position: await nextPosition(tx, 'lessons', subunitId),
        },
        select: { id: true },
      });
      return this.lesson(lesson.id, tx);
    });
  }

  async lesson(lessonId: bigint, db: PrismaTx = this.prisma): Promise<TutorLessonDto> {
    const lesson = await db.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      select: lessonDetailSelect,
    });
    return toDto(TutorLessonDto, {
      id: lesson.id,
      subunitId: lesson.subunitId,
      title: lesson.title,
      description: lesson.description,
      position: lesson.position,
      visibility: lesson.visibility,
      isFreePreview: lesson.isFreePreview,
      ppqDisplayMode: lesson.ppqDisplayMode,
      effectivePpqDisplayMode: lesson.ppqDisplayMode ?? lesson.subunit.unit.course.ppqDisplayMode,
      video: lesson.videoId === null ? null : await this.videos.status(lesson.videoId, db),
      attachments: await Promise.all(
        lesson.attachments.map(async (attachment) => ({
          id: attachment.id,
          displayName: attachment.displayName,
          kind: attachment.kind,
          position: attachment.position,
          fileName: attachment.file.originalFilename,
          sizeBytes: Number(attachment.file.sizeBytes),
          downloadUrl: await this.mediaUrls.downloadUrl(attachment.file, attachment.displayName),
        })),
      ),
      chapterCount: lesson.video?._count.chapters ?? 0,
      pastPaperQuestionCount: lesson._count.pastPaperQuestions,
    });
  }

  /** Title and description are text edits; the rest changes what students see (structure). */
  async updateLesson(
    lessonId: bigint,
    courseId: bigint,
    dto: UpdateLessonDto,
  ): Promise<TutorLessonDto> {
    const structural =
      dto.visibility !== undefined ||
      dto.isFreePreview !== undefined ||
      dto.ppqDisplayMode !== undefined;
    return this.prisma.$transaction(async (tx) => {
      if (structural) await this.editPolicy.assertEditable(courseId, 'structure', tx);
      await tx.lesson.update({
        where: { id: lessonId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.visibility !== undefined ? { visibility: dto.visibility } : {}),
          ...(dto.isFreePreview !== undefined ? { isFreePreview: dto.isFreePreview } : {}),
          ...(dto.ppqDisplayMode !== undefined ? { ppqDisplayMode: dto.ppqDisplayMode } : {}),
        },
      });
      return this.lesson(lessonId, tx);
    });
  }

  async deleteLesson(lessonId: bigint, courseId: bigint): Promise<CurriculumDto> {
    return this.deleteScope({ lessonId }, courseId, async (tx) => {
      const lesson = await tx.lesson.delete({
        where: { id: lessonId },
        select: { subunitId: true, position: true },
      });
      await closeGap(tx, 'lessons', lesson.subunitId, lesson.position);
    });
  }

  async reorderLessons(
    subunitId: bigint,
    courseId: bigint,
    dto: ReorderDto,
  ): Promise<CurriculumDto> {
    return this.prisma.$transaction(async (tx) => {
      await reorder(tx, 'lessons', subunitId, dto);
      return this.tree(courseId, tx);
    });
  }

  /** T-VID-01..03: attach an uploaded video; a replaced video is deleted with its storage. */
  setLessonVideo(lessonId: bigint, tutorId: bigint, videoId: bigint): Promise<VideoStatusDto> {
    return this.videos.attachToLesson(lessonId, tutorId, videoId);
  }

  async removeLessonVideo(lessonId: bigint): Promise<TutorLessonDto> {
    await this.videos.detachFromLesson(lessonId);
    return this.lesson(lessonId);
  }

  private async assertSubunitTag(
    tx: PrismaTx,
    courseId: bigint,
    unitId: bigint,
    syllabusSubunitId: number,
  ): Promise<void> {
    const unit = await tx.courseUnit.findUniqueOrThrow({
      where: { id: unitId },
      select: { syllabusUnitId: true },
    });
    await assertSyllabusSubunit(tx, courseId, syllabusSubunitId, unit.syllabusUnitId);
  }

  /**
   * Deletes a subtree in one transaction: refused when students took a quiz
   * in it; its videos and files are removed after the commit.
   */
  private async deleteScope(
    scope: ContentScope,
    courseId: bigint,
    remove: (tx: PrismaTx) => Promise<void>,
  ): Promise<CurriculumDto> {
    const { media, tree } = await this.prisma.$transaction(async (tx) => {
      await assertNoQuizAttempts(tx, scope);
      const collected = await collectScopeMedia(tx, scope);
      await remove(tx);
      return { media: collected, tree: await this.tree(courseId, tx) };
    });
    await this.files.removeVideos(media.videoIds);
    await this.files.removeUnreferenced(media.fileIds);
    return tree;
  }
}
