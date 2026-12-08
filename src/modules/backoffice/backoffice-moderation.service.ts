import { Injectable, Logger } from '@nestjs/common';
import { PageDto } from '../../common/dto/pagination.dto';
import { toDto } from '../../common/serialization/serialization';
import type { Prisma } from '../../generated/prisma/client';
import { ReportStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { reviewerDisplayName } from '../catalogue/catalogue.service';
import { CourseReportDto } from '../insights/dto/insights.dto';
import { reportTargetSelect, toReportTarget } from '../insights/report-targets';
import { RatingStatsService } from '../reviews/rating-stats.service';
import {
  BackofficeFeedbackDto,
  type BackofficeReportQueryDto,
  BackofficeReviewDto,
  type BackofficeReviewQueryDto,
  type FeedbackListQueryDto,
} from './dto/backoffice.dto';

const reviewSelect = {
  id: true,
  rating: true,
  comment: true,
  createdAt: true,
  hiddenAt: true,
  hiddenReason: true,
  reply: { select: { body: true } },
  enrolment: {
    select: {
      course: { select: { id: true, title: true } },
      student: { select: { fullName: true } },
    },
  },
} satisfies Prisma.CourseReviewSelect;

type ReviewRow = Prisma.CourseReviewGetPayload<{ select: typeof reviewSelect }>;

const reportSelect = {
  id: true,
  category: true,
  description: true,
  status: true,
  createdAt: true,
  resolvedAt: true,
  ...reportTargetSelect,
} satisfies Prisma.ProblemReportSelect;

type ReportRow = Prisma.ProblemReportGetPayload<{ select: typeof reportSelect }>;

/** Statuses that close a report. */
const CLOSED_STATUSES: ReadonlySet<ReportStatus> = new Set([
  ReportStatus.RESOLVED,
  ReportStatus.DISMISSED,
]);

function toReviewDto(row: ReviewRow): BackofficeReviewDto {
  return toDto(BackofficeReviewDto, {
    id: row.id,
    courseId: row.enrolment.course.id,
    courseTitle: row.enrolment.course.title,
    rating: row.rating,
    comment: row.comment,
    // The team works with the same short name; full names are not needed to moderate.
    reviewerName: reviewerDisplayName(row.enrolment.student.fullName),
    createdAt: row.createdAt,
    hiddenAt: row.hiddenAt,
    hiddenReason: row.hiddenReason,
    replyBody: row.reply?.body ?? null,
  });
}

function toReportDto({
  lesson,
  quizQuestion,
  pastPaperQuestion,
  ...report
}: ReportRow): CourseReportDto {
  return toDto(CourseReportDto, {
    ...report,
    target: toReportTarget({ lesson, quizQuestion, pastPaperQuestion }),
  });
}

/**
 * Review moderation, problem-report triage and pilot feedback (§8.6).
 * Hiding a review keeps it (G9) but removes it from every public list and
 * from the rating aggregate, recomputed in the same transaction.
 */
@Injectable()
export class BackofficeModerationService {
  private readonly logger = new Logger(BackofficeModerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ratingStats: RatingStatsService,
  ) {}

  async reviews(query: BackofficeReviewQueryDto): Promise<PageDto<BackofficeReviewDto>> {
    const where: Prisma.CourseReviewWhereInput = {
      ...(query.hidden === true ? { hiddenAt: { not: null } } : {}),
      ...(query.hidden === false ? { hiddenAt: null } : {}),
      ...(query.courseId ? { enrolment: { courseId: BigInt(query.courseId) } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.courseReview.count({ where }),
      this.prisma.courseReview.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        select: reviewSelect,
      }),
    ]);
    return PageDto.of(rows.map(toReviewDto), query, total);
  }

  async hideReview(
    adminId: bigint,
    reviewId: bigint,
    reason: string,
  ): Promise<BackofficeReviewDto> {
    const review = await this.setHidden(reviewId, { hiddenAt: new Date(), hiddenReason: reason });
    this.logger.log(`Review ${reviewId} hidden by admin ${adminId}`);
    return review;
  }

  async unhideReview(adminId: bigint, reviewId: bigint): Promise<BackofficeReviewDto> {
    const review = await this.setHidden(reviewId, { hiddenAt: null, hiddenReason: null });
    this.logger.log(`Review ${reviewId} shown again by admin ${adminId}`);
    return review;
  }

  async reports(query: BackofficeReportQueryDto): Promise<PageDto<CourseReportDto>> {
    const where: Prisma.ProblemReportWhereInput = query.status ? { status: query.status } : {};
    const [total, rows] = await Promise.all([
      this.prisma.problemReport.count({ where }),
      this.prisma.problemReport.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        select: reportSelect,
      }),
    ]);
    return PageDto.of(rows.map(toReportDto), query, total);
  }

  /** Closing (RESOLVED, DISMISSED) stamps `resolved_at`; reopening clears it. */
  async setReportStatus(
    adminId: bigint,
    reportId: bigint,
    status: ReportStatus,
  ): Promise<CourseReportDto> {
    const row = await this.prisma.problemReport.update({
      where: { id: reportId },
      data: { status, resolvedAt: CLOSED_STATUSES.has(status) ? new Date() : null },
      select: reportSelect,
    });
    this.logger.log(`Report ${reportId} set to ${status} by admin ${adminId}`);
    return toReportDto(row);
  }

  async feedback(query: FeedbackListQueryDto): Promise<PageDto<BackofficeFeedbackDto>> {
    const where: Prisma.PlatformFeedbackWhereInput = query.role
      ? { user: { role: query.role } }
      : {};
    const [total, rows] = await Promise.all([
      this.prisma.platformFeedback.count({ where }),
      this.prisma.platformFeedback.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        select: {
          id: true,
          rating: true,
          message: true,
          pageContext: true,
          createdAt: true,
          user: { select: { role: true } },
        },
      }),
    ]);
    return PageDto.of(
      rows.map(({ user, ...row }) =>
        toDto(BackofficeFeedbackDto, { ...row, role: user?.role ?? null }),
      ),
      query,
      total,
    );
  }

  private async setHidden(
    reviewId: bigint,
    data: { hiddenAt: Date | null; hiddenReason: string | null },
  ): Promise<BackofficeReviewDto> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.courseReview.update({
        where: { id: reviewId },
        data,
        select: reviewSelect,
      });
      await this.ratingStats.recompute(row.enrolment.course.id, tx);
      return toReviewDto(row);
    });
  }
}
