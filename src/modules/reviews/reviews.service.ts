import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto } from '../../common/serialization/serialization';
import type { AppConfigService } from '../../config/config.module';
import { Prisma } from '../../generated/prisma/client';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  type CreateReviewDto,
  MyReviewDto,
  MyReviewStateDto,
  type UpdateReviewDto,
} from './dto/review.dto';
import { RatingStatsService } from './rating-stats.service';

const reviewSelect = {
  id: true,
  rating: true,
  comment: true,
  createdAt: true,
  updatedAt: true,
  hiddenAt: true,
  reply: { select: { body: true, createdAt: true } },
} satisfies Prisma.CourseReviewSelect;

type ReviewRow = Prisma.CourseReviewGetPayload<{ select: typeof reviewSelect }>;

const COMPLETION_REQUIRED = 'Finish the course to rate it.';

/**
 * Course reviews (§8.4, S-RAT-01..04): one per enrolment (unique in the DB,
 * friendly 409), only by enrolled students (and only after completion when
 * REVIEW_REQUIRES_COMPLETION is on). Every change recomputes the rating
 * stats in the same transaction.
 */
@Injectable()
export class ReviewsService {
  private readonly requiresCompletion: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: RatingStatsService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.requiresCompletion = config.get('learning', { infer: true }).reviewRequiresCompletion;
  }

  async getMine(enrolment: EnrolmentContext): Promise<MyReviewStateDto> {
    const row = await this.prisma.enrolment.findUniqueOrThrow({
      where: { id: enrolment.enrolmentId },
      select: { completedAt: true, review: { select: reviewSelect } },
    });
    const blocked = this.requiresCompletion && row.completedAt === null;
    return toDto(MyReviewStateDto, {
      canReview: !row.review && !blocked,
      reason: row.review
        ? 'You have already rated this course.'
        : blocked
          ? COMPLETION_REQUIRED
          : null,
      review: row.review ? this.toMyReview(row.review, enrolment.courseId) : null,
    });
  }

  async create(enrolment: EnrolmentContext, dto: CreateReviewDto): Promise<MyReviewDto> {
    if (this.requiresCompletion) {
      const row = await this.prisma.enrolment.findUniqueOrThrow({
        where: { id: enrolment.enrolmentId },
        select: { completedAt: true },
      });
      if (!row.completedAt)
        throw AppException.forbidden(ErrorCode.REVIEW_NOT_ALLOWED, COMPLETION_REQUIRED);
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const review = await tx.courseReview.create({
          data: {
            enrolmentId: enrolment.enrolmentId,
            rating: dto.rating,
            comment: dto.comment ?? null,
          },
          select: reviewSelect,
        });
        await this.stats.recompute(enrolment.courseId, tx);
        return this.toMyReview(review, enrolment.courseId);
      });
    } catch (error) {
      // The unique constraint aborts the transaction, so it is mapped here.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw AppException.conflict(
          ErrorCode.REVIEW_ALREADY_EXISTS,
          'You have already rated this course. You can edit your review instead.',
        );
      }
      throw error;
    }
  }

  async update(enrolment: EnrolmentContext, dto: UpdateReviewDto): Promise<MyReviewDto> {
    return this.prisma.$transaction(async (tx) => {
      const id = await this.ownReviewId(tx, enrolment);
      const review = await tx.courseReview.update({
        where: { id },
        data: {
          ...(dto.rating !== undefined ? { rating: dto.rating } : {}),
          ...(dto.comment !== undefined ? { comment: dto.comment } : {}),
        },
        select: reviewSelect,
      });
      if (dto.rating !== undefined) await this.stats.recompute(enrolment.courseId, tx);
      return this.toMyReview(review, enrolment.courseId);
    });
  }

  async remove(enrolment: EnrolmentContext): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const id = await this.ownReviewId(tx, enrolment);
      await tx.courseReview.delete({ where: { id } });
      await this.stats.recompute(enrolment.courseId, tx);
    });
  }

  private async ownReviewId(tx: PrismaTx, enrolment: EnrolmentContext): Promise<bigint> {
    const review = await tx.courseReview.findUnique({
      where: { enrolmentId: enrolment.enrolmentId },
      select: { id: true },
    });
    if (!review) throw AppException.notFound('You have not rated this course yet.');
    return review.id;
  }

  private toMyReview(review: ReviewRow, courseId: bigint): MyReviewDto {
    return toDto(MyReviewDto, {
      id: review.id,
      courseId,
      rating: review.rating,
      comment: review.comment,
      createdAt: review.createdAt,
      updatedAt: review.updatedAt,
      isHidden: review.hiddenAt !== null,
      reply: review.reply,
    });
  }
}
