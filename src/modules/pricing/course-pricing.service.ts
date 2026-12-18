import { Injectable } from '@nestjs/common';
import { catalogueCourseWhere } from '../../common/authorization/visibility';
import { AppException } from '../../common/errors/app.exception';
import { decimalToNumber, toDto } from '../../common/serialization/serialization';
import { Prisma } from '../../generated/prisma/client';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { CoursePricingDto, PublicCoursePricingDto, type SaleDto } from './dto/pricing.dto';
import { CURRENCY, discountAmount, type SaleRule } from './pricing-math';

const ZERO = new Prisma.Decimal(0);

const saleSelect = {
  id: true,
  courseId: true,
  label: true,
  discountType: true,
  value: true,
  startsAt: true,
  endsAt: true,
} satisfies Prisma.CourseDiscountSelect;

export type SaleRow = Prisma.CourseDiscountGetPayload<{ select: typeof saleSelect }>;

/** Price rows in force at `at`. */
export const priceInForceWhere = (at: Date): Prisma.CoursePriceWhereInput => ({
  validFrom: { lte: at },
  OR: [{ validTo: null }, { validTo: { gt: at } }],
});

export const saleInForceWhere = (at: Date): Prisma.CourseDiscountWhereInput => ({
  startsAt: { lte: at },
  endsAt: { gt: at },
});

export function toSaleDto(row: SaleRow): SaleDto {
  return {
    id: row.id,
    label: row.label,
    discountType: row.discountType,
    value: row.value.toNumber(),
    startsAt: row.startsAt,
    endsAt: row.endsAt,
  };
}

export function toSaleRule(row: SaleRow): SaleRule {
  return { id: row.id, discountType: row.discountType, value: row.value };
}

/**
 * Course list prices (set by the tutor) and sales (set by the team). A price
 * is a period: changing it closes the current row and opens a new one, so the
 * history stays intact and the database rejects overlapping periods.
 */
@Injectable()
export class CoursePricingService {
  constructor(private readonly prisma: PrismaService) {}

  /** List price in force per course; courses without one are free (absent from the map). */
  async currentPrices(
    courseIds: readonly bigint[],
    db: PrismaTx = this.prisma,
    at: Date = new Date(),
  ): Promise<Map<bigint, Prisma.Decimal>> {
    if (courseIds.length === 0) return new Map();
    const rows = await db.coursePrice.findMany({
      where: { courseId: { in: [...courseIds] }, ...priceInForceWhere(at) },
      select: { courseId: true, amount: true },
    });
    return new Map(rows.map((row) => [row.courseId, row.amount]));
  }

  /** The sale running at `at`, per course (at most one: the database forbids overlaps). */
  async activeSales(
    courseIds: readonly bigint[],
    db: PrismaTx = this.prisma,
    at: Date = new Date(),
  ): Promise<Map<bigint, SaleRow>> {
    if (courseIds.length === 0) return new Map();
    const rows = await db.courseDiscount.findMany({
      where: { courseId: { in: [...courseIds] }, ...saleInForceWhere(at) },
      select: saleSelect,
    });
    return new Map(rows.map((row) => [row.courseId, row]));
  }

  /** True when the course has a list price above zero right now. */
  async isPaid(courseId: bigint, db: PrismaTx = this.prisma): Promise<boolean> {
    const price = (await this.currentPrices([courseId], db)).get(courseId);
    return price !== undefined && price.gt(0);
  }

  /** The tutor's price editor: current price, sales and history. */
  async tutorPricing(courseId: bigint, db: PrismaTx = this.prisma): Promise<CoursePricingDto> {
    const now = new Date();
    const [history, sales] = await Promise.all([
      db.coursePrice.findMany({
        where: { courseId },
        orderBy: { validFrom: 'desc' },
        take: 50,
        select: { amount: true, validFrom: true, validTo: true },
      }),
      db.courseDiscount.findMany({
        where: { courseId, endsAt: { gt: now } },
        orderBy: { startsAt: 'asc' },
        select: saleSelect,
      }),
    ]);
    const current = history.find(
      (row) => row.validFrom <= now && (row.validTo === null || row.validTo > now),
    );
    const amount = current?.amount ?? ZERO;
    const activeSale = sales.find((sale) => sale.startsAt <= now) ?? null;
    const effective = activeSale
      ? amount.sub(discountAmount(toSaleRule(activeSale), amount))
      : amount;
    return toDto(CoursePricingDto, {
      courseId,
      currency: CURRENCY,
      amount: amount.toNumber(),
      isFree: amount.lte(0),
      priceSet: current !== undefined,
      validFrom: current?.validFrom ?? null,
      activeSale: activeSale ? toSaleDto(activeSale) : null,
      effectivePrice: effective.toNumber(),
      upcomingSales: sales.filter((sale) => sale.startsAt > now).map(toSaleDto),
      history: history.map((row) => ({
        amount: row.amount.toNumber(),
        validFrom: row.validFrom,
        validTo: row.validTo,
      })),
    });
  }

  /**
   * Sets the list price from now on. Orders already placed keep the price
   * they were quoted. Setting the same price again changes nothing.
   */
  async setPrice(courseId: bigint, amount: number): Promise<CoursePricingDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.writePrice(tx, courseId, amount);
      return this.tutorPricing(courseId, tx);
    });
  }

  /** Closes the current price period and opens a new one (inside the caller's transaction). */
  async writePrice(tx: PrismaTx, courseId: bigint, amount: number): Promise<void> {
    // Serialises concurrent price changes of one course.
    await tx.$queryRaw`SELECT course_id FROM courses WHERE course_id = ${courseId} FOR UPDATE`;
    const now = new Date();
    const next = new Prisma.Decimal(amount).toDecimalPlaces(2);
    const current = await tx.coursePrice.findFirst({
      where: { courseId, ...priceInForceWhere(now) },
      select: { id: true, amount: true },
    });
    if (current?.amount.equals(next)) return;
    if (current) {
      await tx.coursePrice.update({ where: { id: current.id }, data: { validTo: now } });
    }
    await tx.coursePrice.create({ data: { courseId, amount: next, validFrom: now } });
  }

  /** Price on the catalogue course page (published courses only). */
  async publicPricing(courseId: bigint): Promise<PublicCoursePricingDto> {
    const course = await this.prisma.course.findFirst({
      where: { id: courseId, ...catalogueCourseWhere },
      select: { id: true },
    });
    if (!course) throw AppException.notFound('We could not find that course.');
    const [prices, sales] = await Promise.all([
      this.currentPrices([courseId]),
      this.activeSales([courseId]),
    ]);
    const listPrice = prices.get(courseId) ?? ZERO;
    const sale = listPrice.gt(0) ? (sales.get(courseId) ?? null) : null;
    const price = sale ? listPrice.sub(discountAmount(toSaleRule(sale), listPrice)) : listPrice;
    return toDto(PublicCoursePricingDto, {
      courseId,
      currency: CURRENCY,
      listPrice: listPrice.toNumber(),
      isFree: listPrice.lte(0),
      sale: sale ? toSaleDto(sale) : null,
      price: decimalToNumber(price) ?? 0,
    });
  }
}
