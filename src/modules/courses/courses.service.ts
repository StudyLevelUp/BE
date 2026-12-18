import { Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { CourseEditPolicy } from '../../common/guards/course-editable.guard';
import { decimalToNumber, toDto } from '../../common/serialization/serialization';
import { Prisma } from '../../generated/prisma/client';
import { CourseStatus, EnrolmentStatus } from '../../generated/prisma/enums';
import type { PrismaTx } from '../../prisma/prisma.client';
import { isUniqueViolation } from '../../prisma/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import type { VideoStatusDto } from '../media/dto/video.dto';
import { DocumentUploadService } from '../media/documents/document-upload.service';
import { ImageUploadService } from '../media/images/image-upload.service';
import { MediaFilesService } from '../media/media-files.service';
import { MediaUrlService } from '../media/media-url.service';
import { VideoLibraryService } from '../media/video/video-library.service';
import { CoursePricingService } from '../pricing/course-pricing.service';
import { assertNoQuizAttempts, collectScopeMedia } from './content-scope';
import { slugBase, slugWithSuffix } from './course-slug';
import {
  type CreateCourseDto,
  TutorCourseDto,
  TutorCourseSummaryDto,
  type UpdateCourseDto,
} from './dto/course.dto';

const summarySelect = {
  id: true,
  title: true,
  slug: true,
  status: true,
  requiresReview: true,
  publishedAt: true,
  updatedAt: true,
  subject: true,
  thumbnailFile: { select: { storageKey: true } },
  ratingStats: { select: { averageRating: true, ratingCount: true } },
  _count: { select: { enrolments: { where: { status: EnrolmentStatus.ACTIVE } } } },
} satisfies Prisma.CourseSelect;

type SummaryRow = Prisma.CourseGetPayload<{ select: typeof summarySelect }>;

const detailSelect = {
  ...summarySelect,
  shortDescription: true,
  fullDescription: true,
  targetExamYear: true,
  targetStream: true,
  medium: true,
  ppqDisplayMode: true,
  previewVideoId: true,
  questionDocument: { select: { storageKey: true, originalFilename: true } },
  learningOutcomes: { orderBy: { position: 'asc' }, select: { outcomeText: true } },
  submissions: {
    orderBy: { submittedAt: 'desc' },
    take: 1,
    select: { id: true, submittedAt: true, decision: true, reviewerComment: true, decidedAt: true },
  },
} satisfies Prisma.CourseSelect;

/** Statuses in which a never-published course may still be deleted (T-CRS-03). */
const DELETABLE_STATUSES: CourseStatus[] = [CourseStatus.DRAFT, CourseStatus.CHANGES_REQUESTED];

/**
 * The tutor's courses (T-CRS-01..06). Ownership of `:courseId` and the
 * edit rules for the course status are enforced by the route guards; edits
 * whose kind depends on the fields sent are checked here.
 */
@Injectable()
export class CoursesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly editPolicy: CourseEditPolicy,
    private readonly images: ImageUploadService,
    private readonly documents: DocumentUploadService,
    private readonly files: MediaFilesService,
    private readonly mediaUrls: MediaUrlService,
    private readonly videos: VideoLibraryService,
    private readonly pricing: CoursePricingService,
  ) {}

  /** T-CRS-06: status, enrolments and rating of each of my courses, newest first. */
  async list(tutorId: bigint): Promise<TutorCourseSummaryDto[]> {
    const rows = await this.prisma.course.findMany({
      where: { tutorId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      select: summarySelect,
    });
    const ids = rows.map((row) => row.id);
    const [lessonCounts, prices] = await Promise.all([
      this.lessonCounts(ids),
      this.pricing.currentPrices(ids),
    ]);
    return Promise.all(
      rows.map(async (row) =>
        toDto(TutorCourseSummaryDto, await this.summaryData(row, lessonCounts, prices)),
      ),
    );
  }

  /** T-CRS-01: a new DRAFT with a unique slug and an empty rating summary. */
  async create(tutorId: bigint, dto: CreateCourseDto): Promise<TutorCourseDto> {
    const subject = await this.prisma.subject.findFirst({
      where: { id: dto.subjectId, isActive: true },
      select: { code: true },
    });
    if (!subject) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Choose a subject from the list.',
        [{ field: 'subjectId', messages: ['Unknown subject.'] }],
      );
    }
    const base = slugBase(dto.title, subject.code);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const slug = attempt === 0 ? base : slugWithSuffix(base);
      try {
        const id = await this.prisma.$transaction(async (tx) => {
          const course = await tx.course.create({
            data: {
              tutorId,
              subjectId: dto.subjectId,
              title: dto.title,
              slug,
              shortDescription: dto.shortDescription ?? null,
              fullDescription: dto.fullDescription ?? null,
              targetExamYear: dto.targetExamYear ?? null,
              ...(dto.targetStream ? { targetStream: dto.targetStream } : {}),
              ...(dto.medium ? { medium: dto.medium } : {}),
              ...(dto.ppqDisplayMode ? { ppqDisplayMode: dto.ppqDisplayMode } : {}),
              ratingStats: { create: {} },
            },
            select: { id: true },
          });
          await this.writeOutcomes(tx, course.id, dto.learningOutcomes ?? []);
          if (dto.price !== undefined) await this.pricing.writePrice(tx, course.id, dto.price);
          return course.id;
        });
        return this.get(id);
      } catch (error) {
        if (!isUniqueViolation(error, 'slug')) throw error;
      }
    }
    throw AppException.conflict(
      ErrorCode.CONFLICT,
      'Could not create a unique link for this course. Try again.',
    );
  }

  async get(courseId: bigint, db: PrismaTx = this.prisma): Promise<TutorCourseDto> {
    const row = await db.course.findUniqueOrThrow({
      where: { id: courseId },
      select: detailSelect,
    });
    const lessonCounts = await this.lessonCounts([row.id], db);
    const prices = await this.pricing.currentPrices([row.id], db);
    const summary = await this.summaryData(row, lessonCounts, prices);
    return toDto(TutorCourseDto, {
      ...summary,
      shortDescription: row.shortDescription,
      fullDescription: row.fullDescription,
      targetExamYear: row.targetExamYear,
      targetStream: row.targetStream,
      medium: row.medium,
      ppqDisplayMode: row.ppqDisplayMode,
      learningOutcomes: row.learningOutcomes.map((outcome) => outcome.outcomeText),
      previewVideo: await this.videos.statusOrNull(row.previewVideoId, db),
      questionDocument: row.questionDocument
        ? {
            fileName: row.questionDocument.originalFilename,
            downloadUrl: await this.mediaUrls.downloadUrl(row.questionDocument),
          }
        : null,
      latestSubmission: row.submissions[0] ?? null,
      canDelete:
        DELETABLE_STATUSES.includes(row.status) &&
        row.publishedAt === null &&
        row._count.enrolments === 0,
    });
  }

  /** T-CRS-02. The slug never changes, so shared links keep working. */
  async update(courseId: bigint, dto: UpdateCourseDto): Promise<TutorCourseDto> {
    const structural =
      dto.subjectId !== undefined ||
      dto.targetExamYear !== undefined ||
      dto.targetStream !== undefined ||
      dto.medium !== undefined ||
      dto.ppqDisplayMode !== undefined;
    return this.prisma.$transaction(async (tx) => {
      if (structural) await this.editPolicy.assertEditable(courseId, 'structure', tx);
      if (dto.subjectId !== undefined)
        await this.assertSubjectChangeable(tx, courseId, dto.subjectId);
      await tx.course.update({
        where: { id: courseId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.subjectId !== undefined ? { subjectId: dto.subjectId } : {}),
          ...(dto.shortDescription !== undefined ? { shortDescription: dto.shortDescription } : {}),
          ...(dto.fullDescription !== undefined ? { fullDescription: dto.fullDescription } : {}),
          ...(dto.targetExamYear !== undefined ? { targetExamYear: dto.targetExamYear } : {}),
          ...(dto.targetStream !== undefined ? { targetStream: dto.targetStream } : {}),
          ...(dto.medium !== undefined ? { medium: dto.medium } : {}),
          ...(dto.ppqDisplayMode !== undefined ? { ppqDisplayMode: dto.ppqDisplayMode } : {}),
        },
      });
      if (dto.learningOutcomes !== undefined)
        await this.writeOutcomes(tx, courseId, dto.learningOutcomes);
      return this.get(courseId, tx);
    });
  }

  /**
   * T-CRS-03: only courses that were never published (no student has seen
   * them) can be deleted; others are unpublished instead.
   */
  async remove(courseId: bigint): Promise<void> {
    const media = await this.prisma.$transaction(async (tx) => {
      const course = await tx.course.findUniqueOrThrow({
        where: { id: courseId },
        select: { status: true, publishedAt: true, _count: { select: { enrolments: true } } },
      });
      if (
        !DELETABLE_STATUSES.includes(course.status) ||
        course.publishedAt !== null ||
        course._count.enrolments > 0
      ) {
        throw AppException.conflict(
          ErrorCode.COURSE_DELETE_NOT_ALLOWED,
          course.status === CourseStatus.SUBMITTED
            ? 'This course is being reviewed. Withdraw the submission before deleting it.'
            : 'This course has been published, so it cannot be deleted. Unpublish it instead; enrolled students keep access.',
        );
      }
      await assertNoQuizAttempts(tx, { courseId });
      const collected = await collectScopeMedia(tx, { courseId });
      await tx.course.delete({ where: { id: courseId } });
      return collected;
    });
    await this.files.removeVideos(media.videoIds);
    await this.files.removeUnreferenced(media.fileIds);
  }

  /** T-CRS-04: course thumbnail (type and size validated by content). */
  async setThumbnail(
    courseId: bigint,
    tutorId: bigint,
    file: Express.Multer.File | undefined,
  ): Promise<TutorCourseDto> {
    const stored = await this.images.store(tutorId, 'courses', file);
    return this.images.commitStoredFile(tutorId, stored, async (tx, fileId) => {
      const current = await tx.course.findUniqueOrThrow({
        where: { id: courseId },
        select: { thumbnailFileId: true },
      });
      await tx.course.update({ where: { id: courseId }, data: { thumbnailFileId: fileId } });
      return { value: await this.get(courseId, tx), replacedFileId: current.thumbnailFileId };
    });
  }

  async removeThumbnail(courseId: bigint): Promise<TutorCourseDto> {
    const current = await this.prisma.course.findUniqueOrThrow({
      where: { id: courseId },
      select: { thumbnailFileId: true },
    });
    if (current.thumbnailFileId !== null) {
      await this.prisma.course.update({ where: { id: courseId }, data: { thumbnailFileId: null } });
      await this.files.removeUnreferenced([current.thumbnailFileId]);
    }
    return this.get(courseId);
  }

  /** T-VID-08 / S-PPQ-02: the series-level question PDF. */
  async setQuestionDocument(
    courseId: bigint,
    tutorId: bigint,
    file: Express.Multer.File | undefined,
  ): Promise<TutorCourseDto> {
    const stored = await this.documents.store(tutorId, 'course-documents', file);
    return this.images.commitStoredFile(tutorId, stored, async (tx, fileId) => {
      const current = await tx.course.findUniqueOrThrow({
        where: { id: courseId },
        select: { questionDocumentFileId: true },
      });
      await tx.course.update({ where: { id: courseId }, data: { questionDocumentFileId: fileId } });
      return {
        value: await this.get(courseId, tx),
        replacedFileId: current.questionDocumentFileId,
      };
    });
  }

  async removeQuestionDocument(courseId: bigint): Promise<TutorCourseDto> {
    const current = await this.prisma.course.findUniqueOrThrow({
      where: { id: courseId },
      select: { questionDocumentFileId: true },
    });
    if (current.questionDocumentFileId !== null) {
      await this.prisma.course.update({
        where: { id: courseId },
        data: { questionDocumentFileId: null },
      });
      await this.files.removeUnreferenced([current.questionDocumentFileId]);
    }
    return this.get(courseId);
  }

  /** T-CRS-05: an uploaded video becomes the preview; a previous one is deleted. */
  setPreviewVideo(courseId: bigint, tutorId: bigint, videoId: bigint): Promise<VideoStatusDto> {
    return this.videos.attachPreview(courseId, tutorId, videoId);
  }

  async removePreviewVideo(courseId: bigint): Promise<TutorCourseDto> {
    await this.videos.detachPreview(courseId);
    return this.get(courseId);
  }

  /**
   * Syllabus tags (units, subunits, chapters, past-paper questions) belong to
   * a subject, so the subject can only change before anything is tagged.
   */
  private async assertSubjectChangeable(
    tx: PrismaTx,
    courseId: bigint,
    subjectId: number,
  ): Promise<void> {
    const subject = await tx.subject.findFirst({
      where: { id: subjectId, isActive: true },
      select: { id: true },
    });
    if (!subject) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Choose a subject from the list.',
        [{ field: 'subjectId', messages: ['Unknown subject.'] }],
      );
    }
    const lessonWhere = { subunit: { unit: { courseId } } };
    const [units, subunits, chapters, ppqs] = [
      await tx.courseUnit.count({ where: { courseId, syllabusUnitId: { not: null } } }),
      await tx.courseSubunit.count({
        where: { unit: { courseId }, syllabusSubunitId: { not: null } },
      }),
      await tx.videoChapter.count({
        where: { video: { lesson: lessonWhere }, syllabusSubunitId: { not: null } },
      }),
      await tx.pastPaperQuestion.count({
        where: { lesson: lessonWhere, syllabusSubunitId: { not: null } },
      }),
    ];
    if (units + subunits + chapters + ppqs > 0) {
      const current = await tx.course.findUniqueOrThrow({
        where: { id: courseId },
        select: { subjectId: true },
      });
      if (current.subjectId !== subjectId) {
        throw AppException.conflict(
          ErrorCode.CONFLICT,
          'Units, chapters or past-paper questions are tagged with the current subject’s syllabus. Remove those tags before changing the subject.',
        );
      }
    }
  }

  private async writeOutcomes(
    tx: PrismaTx,
    courseId: bigint,
    outcomes: readonly string[],
  ): Promise<void> {
    await tx.courseLearningOutcome.deleteMany({ where: { courseId } });
    if (outcomes.length > 0) {
      await tx.courseLearningOutcome.createMany({
        data: outcomes.map((outcomeText, index) => ({
          courseId,
          position: index + 1,
          outcomeText,
        })),
      });
    }
  }

  /** All lessons (any visibility) per course, for the tutor's lists. */
  private async lessonCounts(
    courseIds: readonly bigint[],
    db: PrismaTx = this.prisma,
  ): Promise<Map<bigint, number>> {
    if (courseIds.length === 0) return new Map();
    const rows = await db.$queryRaw<{ courseId: bigint; count: number }[]>`
      SELECT u.course_id AS "courseId", COUNT(l.lesson_id)::int AS count
      FROM course_units u
      JOIN course_subunits s ON s.unit_id = u.unit_id
      JOIN lessons l ON l.subunit_id = s.subunit_id
      WHERE u.course_id IN (${Prisma.join([...courseIds])})
      GROUP BY u.course_id`;
    return new Map(rows.map((row) => [row.courseId, row.count]));
  }

  private async summaryData(
    row: SummaryRow,
    lessonCounts: ReadonlyMap<bigint, number>,
    prices: ReadonlyMap<bigint, Prisma.Decimal>,
  ) {
    return {
      id: row.id,
      title: row.title,
      slug: row.slug,
      status: row.status,
      requiresReview: row.requiresReview,
      subject: row.subject,
      thumbnailUrl: await this.mediaUrls.viewUrl(row.thumbnailFile),
      enrolmentCount: row._count.enrolments,
      averageRating: decimalToNumber(row.ratingStats?.averageRating) ?? 0,
      ratingCount: row.ratingStats?.ratingCount ?? 0,
      lessonCount: lessonCounts.get(row.id) ?? 0,
      price: prices.get(row.id)?.toNumber() ?? 0,
      publishedAt: row.publishedAt,
      updatedAt: row.updatedAt,
    };
  }
}
