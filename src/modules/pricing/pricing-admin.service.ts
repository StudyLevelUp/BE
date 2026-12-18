import { Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { PageDto } from '../../common/dto/pagination.dto';
import { toDto, toDtos } from '../../common/serialization/serialization';
import { Prisma } from '../../generated/prisma/client';
import { DiscountType, PromoScope } from '../../generated/prisma/enums';
import type { PrismaTx } from '../../prisma/prisma.client';
import { isUniqueViolation } from '../../prisma/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CourseDiscountDto,
  type CreateCourseDiscountDto,
  type CreatePromoCodeDto,
  PromoCodeDto,
  type PromoCodeQueryDto,
  type UpdateCourseDiscountDto,
  type UpdatePromoCodeDto,
} from './dto/pricing.dto';

const discountSelect = {
  id: true,
  courseId: true,
  label: true,
  discountType: true,
  value: true,
  startsAt: true,
  endsAt: true,
  createdAt: true,
  course: { select: { title: true } },
} satisfies Prisma.CourseDiscountSelect;

type DiscountRow = Prisma.CourseDiscountGetPayload<{ select: typeof discountSelect }>;

const promoSelect = {
  id: true,
  code: true,
  description: true,
  tutorId: true,
  discountType: true,
  value: true,
  scope: true,
  appliesToSaleItems: true,
  startsAt: true,
  endsAt: true,
  maxRedemptions: true,
  maxPerStudent: true,
  isActive: true,
  createdAt: true,
  courses: { select: { courseId: true } },
  _count: { select: { redemptions: true } },
} satisfies Prisma.PromoCodeSelect;

type PromoRow = Prisma.PromoCodeGetPayload<{ select: typeof promoSelect }>;

const invalid = (field: string, message: string) =>
  AppException.badRequest(ErrorCode.VALIDATION_FAILED, message, [{ field, messages: [message] }]);

function assertValue(discountType: DiscountType, value: number): void {
  if (discountType === DiscountType.PERCENT && value > 100) {
    throw invalid('value', 'A percentage discount cannot be more than 100.');
  }
}

/** §8.6 back office: course sales and promo codes. Tutors only set list prices. */
@Injectable()
export class PricingAdminService {
  constructor(private readonly prisma: PrismaService) {}

  // -------------------------------------------------------------------------
  // Sales (course discounts)
  // -------------------------------------------------------------------------

  async listDiscounts(courseId: bigint): Promise<CourseDiscountDto[]> {
    await this.assertCourse(courseId);
    const rows = await this.prisma.courseDiscount.findMany({
      where: { courseId },
      orderBy: { startsAt: 'desc' },
      select: discountSelect,
    });
    return rows.map((row) => this.discountDto(row));
  }

  async createDiscount(courseId: bigint, dto: CreateCourseDiscountDto): Promise<CourseDiscountDto> {
    await this.assertCourse(courseId);
    assertValue(dto.discountType, dto.value);
    this.assertPeriod(dto.startsAt, dto.endsAt);
    await this.assertNoOverlap(courseId, dto.startsAt, dto.endsAt);
    const row = await this.prisma.courseDiscount.create({
      data: {
        courseId,
        label: dto.label ?? null,
        discountType: dto.discountType,
        value: dto.value,
        startsAt: dto.startsAt,
        endsAt: dto.endsAt,
      },
      select: discountSelect,
    });
    return this.discountDto(row);
  }

  async updateDiscount(
    discountId: bigint,
    dto: UpdateCourseDiscountDto,
  ): Promise<CourseDiscountDto> {
    const current = await this.prisma.courseDiscount.findUnique({
      where: { id: discountId },
      select: discountSelect,
    });
    if (!current) throw AppException.notFound('We could not find that sale.');
    const discountType = dto.discountType ?? current.discountType;
    const value = dto.value ?? current.value.toNumber();
    const startsAt = dto.startsAt ?? current.startsAt;
    const endsAt = dto.endsAt ?? current.endsAt;
    assertValue(discountType, value);
    this.assertPeriod(startsAt, endsAt);
    await this.assertNoOverlap(current.courseId, startsAt, endsAt, discountId);
    const row = await this.prisma.courseDiscount.update({
      where: { id: discountId },
      data: {
        ...(dto.label !== undefined ? { label: dto.label } : {}),
        discountType,
        value,
        startsAt,
        endsAt,
      },
      select: discountSelect,
    });
    return this.discountDto(row);
  }

  /**
   * A sale that orders already used is ended now instead of deleted, so the
   * orders keep their link to it.
   */
  async removeDiscount(discountId: bigint): Promise<void> {
    const sale = await this.prisma.courseDiscount.findUnique({
      where: { id: discountId },
      select: { startsAt: true, endsAt: true, _count: { select: { orderItems: true } } },
    });
    if (!sale) throw AppException.notFound('We could not find that sale.');
    const now = new Date();
    if (sale._count.orderItems > 0 && sale.startsAt < now) {
      if (sale.endsAt > now) {
        await this.prisma.courseDiscount.update({
          where: { id: discountId },
          data: { endsAt: now },
        });
      }
      return;
    }
    await this.prisma.courseDiscount.delete({ where: { id: discountId } });
  }

  // -------------------------------------------------------------------------
  // Promo codes
  // -------------------------------------------------------------------------

  async listPromoCodes(query: PromoCodeQueryDto): Promise<PageDto<PromoCodeDto>> {
    const now = new Date();
    const where: Prisma.PromoCodeWhereInput = {
      ...(query.search ? { code: { contains: query.search, mode: 'insensitive' } } : {}),
      ...(query.active === true
        ? {
            isActive: true,
            startsAt: { lte: now },
            OR: [{ endsAt: null }, { endsAt: { gt: now } }],
          }
        : query.active === false
          ? {
              OR: [{ isActive: false }, { startsAt: { gt: now } }, { endsAt: { lte: now } }],
            }
          : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.promoCode.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        select: promoSelect,
      }),
      this.prisma.promoCode.count({ where }),
    ]);
    return PageDto.of(toDtos(PromoCodeDto, rows.map(promoData)), query, total);
  }

  async getPromoCode(promoCodeId: bigint): Promise<PromoCodeDto> {
    const row = await this.prisma.promoCode.findUnique({
      where: { id: promoCodeId },
      select: promoSelect,
    });
    if (!row) throw AppException.notFound('We could not find that promo code.');
    return toDto(PromoCodeDto, promoData(row));
  }

  async createPromoCode(dto: CreatePromoCodeDto): Promise<PromoCodeDto> {
    assertValue(dto.discountType, dto.value);
    const startsAt = dto.startsAt ?? new Date();
    if (dto.endsAt) this.assertPeriod(startsAt, dto.endsAt);
    const tutorId = dto.tutorId ? BigInt(dto.tutorId) : null;
    const scope = dto.scope ?? PromoScope.SELECTED_COURSES;
    const courseIds = (dto.courseIds ?? []).map((id) => BigInt(id));
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        if (tutorId !== null) await this.assertTutor(tx, tutorId);
        await this.assertCourses(tx, scope, courseIds, tutorId);
        const promo = await tx.promoCode.create({
          data: {
            code: dto.code,
            description: dto.description ?? null,
            tutorId,
            discountType: dto.discountType,
            value: dto.value,
            scope,
            appliesToSaleItems: dto.appliesToSaleItems ?? true,
            startsAt,
            endsAt: dto.endsAt ?? null,
            maxRedemptions: dto.maxRedemptions ?? null,
            maxPerStudent: dto.maxPerStudent ?? 1,
            isActive: dto.isActive ?? true,
          },
          select: { id: true },
        });
        if (scope === PromoScope.SELECTED_COURSES) {
          await tx.promoCodeCourse.createMany({
            data: courseIds.map((courseId) => ({ promoCodeId: promo.id, courseId })),
          });
        }
        return promo.id;
      });
      return this.getPromoCode(id);
    } catch (error) {
      if (isUniqueViolation(error, 'code')) {
        throw AppException.conflict(
          ErrorCode.UNIQUE_CONSTRAINT_VIOLATION,
          'This code is already taken.',
          {
            fields: ['code'],
          },
        );
      }
      throw error;
    }
  }

  async updatePromoCode(promoCodeId: bigint, dto: UpdatePromoCodeDto): Promise<PromoCodeDto> {
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.promoCode.findUnique({
        where: { id: promoCodeId },
        select: promoSelect,
      });
      if (!current) throw AppException.notFound('We could not find that promo code.');
      const discountType = dto.discountType ?? current.discountType;
      const value = dto.value ?? current.value.toNumber();
      assertValue(discountType, value);
      const startsAt = dto.startsAt ?? current.startsAt;
      const endsAt = dto.endsAt !== undefined ? dto.endsAt : current.endsAt;
      if (endsAt) this.assertPeriod(startsAt, endsAt);
      const scope = dto.scope ?? current.scope;
      const courseIds =
        dto.courseIds !== undefined
          ? dto.courseIds.map((id) => BigInt(id))
          : current.courses.map((course) => course.courseId);
      await this.assertCourses(tx, scope, courseIds, current.tutorId);

      await tx.promoCode.update({
        where: { id: promoCodeId },
        data: {
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          discountType,
          value,
          scope,
          ...(dto.appliesToSaleItems !== undefined
            ? { appliesToSaleItems: dto.appliesToSaleItems }
            : {}),
          startsAt,
          endsAt,
          ...(dto.maxRedemptions !== undefined ? { maxRedemptions: dto.maxRedemptions } : {}),
          ...(dto.maxPerStudent !== undefined ? { maxPerStudent: dto.maxPerStudent } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      if (dto.courseIds !== undefined || dto.scope !== undefined) {
        await tx.promoCodeCourse.deleteMany({ where: { promoCodeId } });
        if (scope === PromoScope.SELECTED_COURSES) {
          await tx.promoCodeCourse.createMany({
            data: courseIds.map((courseId) => ({ promoCodeId, courseId })),
          });
        }
      }
    });
    return this.getPromoCode(promoCodeId);
  }

  /** A code that orders already used cannot be deleted: deactivate it instead. */
  async removePromoCode(promoCodeId: bigint): Promise<void> {
    const promo = await this.prisma.promoCode.findUnique({
      where: { id: promoCodeId },
      select: { _count: { select: { orders: true } } },
    });
    if (!promo) throw AppException.notFound('We could not find that promo code.');
    if (promo._count.orders > 0) {
      throw AppException.conflict(
        ErrorCode.PROMO_CODE_IN_USE,
        'Orders have used this code, so it cannot be deleted. Deactivate it instead.',
      );
    }
    await this.prisma.promoCode.delete({ where: { id: promoCodeId } });
  }

  // -------------------------------------------------------------------------

  private discountDto(row: DiscountRow): CourseDiscountDto {
    return toDto(CourseDiscountDto, {
      id: row.id,
      courseId: row.courseId,
      courseTitle: row.course.title,
      label: row.label,
      discountType: row.discountType,
      value: row.value.toNumber(),
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      createdAt: row.createdAt,
    });
  }

  private async assertCourse(courseId: bigint): Promise<void> {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true },
    });
    if (!course) throw AppException.notFound('We could not find that course.');
  }

  private async assertTutor(tx: PrismaTx, tutorId: bigint): Promise<void> {
    const tutor = await tx.tutorProfile.findUnique({
      where: { id: tutorId },
      select: { id: true },
    });
    if (!tutor) throw invalid('tutorId', 'Unknown tutor.');
  }

  private async assertCourses(
    tx: PrismaTx,
    scope: PromoScope,
    courseIds: readonly bigint[],
    tutorId: bigint | null,
  ): Promise<void> {
    if (scope !== PromoScope.SELECTED_COURSES) return;
    if (courseIds.length === 0) throw invalid('courseIds', 'Choose at least one course.');
    const found = await tx.course.count({
      where: { id: { in: [...courseIds] }, ...(tutorId !== null ? { tutorId } : {}) },
    });
    if (found !== courseIds.length) {
      throw invalid(
        'courseIds',
        tutorId !== null
          ? "Some courses do not exist or are not this tutor's courses."
          : 'Some courses do not exist.',
      );
    }
  }

  private assertPeriod(startsAt: Date, endsAt: Date): void {
    if (endsAt <= startsAt) throw invalid('endsAt', 'The end must be after the start.');
  }

  /** Friendly check before the EXCLUDE constraint (which still guards races). */
  private async assertNoOverlap(
    courseId: bigint,
    startsAt: Date,
    endsAt: Date,
    exceptId?: bigint,
  ): Promise<void> {
    const overlapping = await this.prisma.courseDiscount.findFirst({
      where: {
        courseId,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        ...(exceptId !== undefined ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (overlapping) {
      throw AppException.conflict(
        ErrorCode.PERIOD_OVERLAP,
        'This course already has a sale during that period.',
      );
    }
  }
}

function promoData(row: PromoRow) {
  return {
    ...row,
    value: row.value.toNumber(),
    courseIds: row.courses.map((course) => course.courseId.toString()),
    redemptionCount: row._count.redemptions,
  };
}
