import { Injectable } from '@nestjs/common';
import { PageDto } from '../../common/dto/pagination.dto';
import { AppException } from '../../common/errors/app.exception';
import { toDto } from '../../common/serialization/serialization';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { reviewerDisplayName } from '../catalogue/catalogue.service';
import {
  CourseReportDto,
  type ReportListQueryDto,
  type SaveReviewReplyDto,
  TutorReviewDto,
  type TutorReviewQueryDto,
} from './dto/insights.dto';
import { reportsInCourseWhere, reportTargetSelect, toReportTarget } from './report-targets';

const reviewSelect = {
  id: true,
  rating: true,
  comment: true,
  createdAt: true,
  updatedAt: true,
  enrolment: { select: { student: { select: { fullName: true } } } },
  reply: { select: { body: true, createdAt: true, updatedAt: true } },
} satisfies Prisma.CourseReviewSelect;

type ReviewRow = Prisma.CourseReviewGetPayload<{ select: typeof reviewSelect }>;

function toReviewDto(row: ReviewRow): TutorReviewDto {
  return toDto(TutorReviewDto, {
    id: row.id,
    rating: row.rating,
    comment: row.comment,
    // Students are often minors: tutors see the same short name as everyone.
    reviewerName: reviewerDisplayName(row.enrolment.student.fullName),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    reply: row.reply,
  });
}

/**
 * What students say about a course: reviews with the tutor's public reply
 * (T-INS-01, T-INS-07) and problem reports (T-INS-06). Reviews hidden by
 * the team are not shown or replied to.
 */
@Injectable()
export class CourseFeedbackService {
  constructor(private readonly prisma: PrismaService) {}

  async reviews(courseId: bigint, query: TutorReviewQueryDto): Promise<PageDto<TutorReviewDto>> {
    const where: Prisma.CourseReviewWhereInput = {
      hiddenAt: null,
      enrolment: { courseId },
      ...(query.rating !== undefined ? { rating: query.rating } : {}),
      ...(query.replied === true ? { reply: { isNot: null } } : {}),
      ...(query.replied === false ? { reply: { is: null } } : {}),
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

  /** T-INS-07: one public reply per review; saving again edits it. */
  async saveReply(reviewId: bigint, dto: SaveReviewReplyDto): Promise<TutorReviewDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.assertVisible(tx, reviewId);
      await tx.reviewReply.upsert({
        where: { reviewId },
        create: { reviewId, body: dto.body },
        update: { body: dto.body },
      });
      return toReviewDto(
        await tx.courseReview.findUniqueOrThrow({ where: { id: reviewId }, select: reviewSelect }),
      );
    });
  }

  async deleteReply(reviewId: bigint): Promise<TutorReviewDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.assertVisible(tx, reviewId);
      await tx.reviewReply.deleteMany({ where: { reviewId } });
      return toReviewDto(
        await tx.courseReview.findUniqueOrThrow({ where: { id: reviewId }, select: reviewSelect }),
      );
    });
  }

  /** T-INS-06: newest first; the reporter is never revealed. */
  async reports(courseId: bigint, query: ReportListQueryDto): Promise<PageDto<CourseReportDto>> {
    const where: Prisma.ProblemReportWhereInput = {
      AND: [reportsInCourseWhere(courseId), ...(query.status ? [{ status: query.status }] : [])],
    };
    const [total, rows] = await Promise.all([
      this.prisma.problemReport.count({ where }),
      this.prisma.problemReport.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        select: {
          id: true,
          category: true,
          description: true,
          status: true,
          createdAt: true,
          resolvedAt: true,
          ...reportTargetSelect,
        },
      }),
    ]);
    return PageDto.of(
      rows.map(({ lesson, quizQuestion, pastPaperQuestion, ...report }) =>
        toDto(CourseReportDto, {
          ...report,
          target: toReportTarget({ lesson, quizQuestion, pastPaperQuestion }),
        }),
      ),
      query,
      total,
    );
  }

  private async assertVisible(tx: PrismaTx, reviewId: bigint): Promise<void> {
    const review = await tx.courseReview.findUniqueOrThrow({
      where: { id: reviewId },
      select: { hiddenAt: true },
    });
    if (review.hiddenAt !== null) {
      throw AppException.notFound('This review is no longer shown, so it cannot be answered.');
    }
  }
}
