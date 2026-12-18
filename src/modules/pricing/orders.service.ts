import { Injectable, Logger } from '@nestjs/common';
import { catalogueCourseWhere } from '../../common/authorization/visibility';
import { PageDto, type PageQueryDto } from '../../common/dto/pagination.dto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto } from '../../common/serialization/serialization';
import { Prisma } from '../../generated/prisma/client';
import { EnrolmentStatus, OrderStatus, PaymentStatus } from '../../generated/prisma/enums';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { CourseCompletionService } from '../progress/course-completion.service';
import { CoursePricingService, toSaleRule } from './course-pricing.service';
import {
  BackofficeOrderDto,
  type CreateRefundDto,
  OrderDto,
  type OrderListQueryDto,
  OrderQuoteDto,
  type OrderRequestDto,
  type RecordPaymentDto,
} from './dto/pricing.dto';
import { CURRENCY, priceLine, type PricedLine, type PromoRule, sumDecimals } from './pricing-math';

const ZERO = new Prisma.Decimal(0);

const orderSelect = {
  id: true,
  studentId: true,
  status: true,
  createdAt: true,
  expiresAt: true,
  paidAt: true,
  closedAt: true,
  promoCodeId: true,
  promoCode: { select: { code: true } },
  items: {
    orderBy: { courseId: 'asc' },
    select: {
      courseId: true,
      listPrice: true,
      saleDiscount: true,
      promoDiscount: true,
      finalAmount: true,
      course: { select: { title: true } },
    },
  },
} satisfies Prisma.OrderSelect;

const backofficeOrderSelect = {
  ...orderSelect,
  student: { select: { id: true, fullName: true, user: { select: { phone: true } } } },
  payments: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      provider: true,
      providerReference: true,
      amount: true,
      status: true,
      failureReason: true,
      createdAt: true,
      completedAt: true,
      refunds: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          amount: true,
          reason: true,
          providerReference: true,
          refundedBy: true,
          createdAt: true,
        },
      },
    },
  },
} satisfies Prisma.OrderSelect;

type OrderRow = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;
type BackofficeOrderRow = Prisma.OrderGetPayload<{ select: typeof backofficeOrderSelect }>;

interface QuotedLine extends PricedLine {
  courseId: bigint;
  title: string;
}

interface Quote {
  lines: QuotedLine[];
  promo: { id: bigint; code: string } | null;
}

const PAYABLE_STATUSES: OrderStatus[] = [OrderStatus.PENDING, OrderStatus.FAILED];

function totals(
  lines: readonly Pick<
    PricedLine,
    'listPrice' | 'saleDiscount' | 'promoDiscount' | 'finalAmount'
  >[],
) {
  return {
    currency: CURRENCY,
    subtotal: sumDecimals(lines.map((line) => line.listPrice)).toNumber(),
    saleDiscount: sumDecimals(lines.map((line) => line.saleDiscount)).toNumber(),
    promoDiscount: sumDecimals(lines.map((line) => line.promoDiscount)).toNumber(),
    total: sumDecimals(lines.map((line) => line.finalAmount)).toNumber(),
  };
}

function orderData(row: OrderRow) {
  const lines = row.items.map((item) => ({
    courseId: item.courseId,
    title: item.course.title,
    listPrice: item.listPrice,
    saleDiscount: item.saleDiscount,
    promoDiscount: item.promoDiscount,
    finalAmount: item.finalAmount ?? item.listPrice.sub(item.saleDiscount).sub(item.promoDiscount),
  }));
  return {
    id: row.id,
    status: row.status,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    paidAt: row.paidAt,
    closedAt: row.closedAt,
    promoCode: row.promoCode?.code ?? null,
    ...totals(lines),
    items: lines.map((line) => ({
      courseId: line.courseId,
      title: line.title,
      listPrice: line.listPrice.toNumber(),
      saleDiscount: line.saleDiscount.toNumber(),
      promoDiscount: line.promoDiscount.toNumber(),
      finalAmount: line.finalAmount.toNumber(),
    })),
  };
}

function backofficeOrderData(row: BackofficeOrderRow) {
  return {
    ...orderData(row),
    student: { id: row.student.id, fullName: row.student.fullName, phone: row.student.user.phone },
    payments: row.payments.map((payment) => ({
      ...payment,
      amount: payment.amount.toNumber(),
      refunds: payment.refunds.map((refund) => ({ ...refund, amount: refund.amount.toNumber() })),
    })),
  };
}

/**
 * Buying paid courses: a quote, a pending order, then payment. Payment
 * gateways are not connected yet; the team confirms bank transfers and other
 * payments in the back office, which enrols the student. An order whose total
 * is zero (a 100 % promo code) is paid at once.
 */
@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: CoursePricingService,
    private readonly completion: CourseCompletionService,
  ) {}

  // -------------------------------------------------------------------------
  // Student
  // -------------------------------------------------------------------------

  async quote(studentId: bigint, dto: OrderRequestDto): Promise<OrderQuoteDto> {
    const quote = await this.priceCourses(this.prisma, studentId, dto);
    return toDto(OrderQuoteDto, this.quoteData(quote));
  }

  async create(studentId: bigint, dto: OrderRequestDto): Promise<OrderDto> {
    const orderId = await this.prisma.$transaction(async (tx) => {
      const quote = await this.priceCourses(tx, studentId, dto);
      const order = await tx.order.create({
        data: {
          studentId,
          promoCodeId: quote.promo?.id ?? null,
          items: {
            create: quote.lines.map((line) => ({
              courseId: line.courseId,
              listPrice: line.listPrice,
              saleDiscount: line.saleDiscount,
              promoDiscount: line.promoDiscount,
              discountId: line.discountId,
            })),
          },
        },
        select: { id: true },
      });
      const total = sumDecimals(quote.lines.map((line) => line.finalAmount));
      if (total.lte(0)) await this.markPaid(tx, order.id);
      return order.id;
    });
    return this.getMine(studentId, orderId);
  }

  async listMine(studentId: bigint, query: PageQueryDto): Promise<PageDto<OrderDto>> {
    const where = { studentId };
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        select: orderSelect,
      }),
      this.prisma.order.count({ where }),
    ]);
    return PageDto.of(
      rows.map((row) => toDto(OrderDto, orderData(row))),
      query,
      total,
    );
  }

  async getMine(studentId: bigint, orderId: bigint): Promise<OrderDto> {
    const row = await this.prisma.order.findFirst({
      where: { id: orderId, studentId },
      select: orderSelect,
    });
    if (!row) throw AppException.notFound('We could not find that order.');
    return toDto(OrderDto, orderData(row));
  }

  async cancelMine(studentId: bigint, orderId: bigint): Promise<OrderDto> {
    const updated = await this.prisma.order.updateMany({
      where: { id: orderId, studentId, status: { in: PAYABLE_STATUSES } },
      data: { status: OrderStatus.CANCELLED, closedAt: new Date() },
    });
    if (updated.count === 0) {
      const exists = await this.prisma.order.count({ where: { id: orderId, studentId } });
      if (!exists) throw AppException.notFound('We could not find that order.');
      throw AppException.conflict(
        ErrorCode.ORDER_NOT_CANCELLABLE,
        'Only an unpaid order can be cancelled.',
      );
    }
    return this.getMine(studentId, orderId);
  }

  // -------------------------------------------------------------------------
  // Back office
  // -------------------------------------------------------------------------

  async adminList(query: OrderListQueryDto): Promise<PageDto<BackofficeOrderDto>> {
    const where: Prisma.OrderWhereInput = query.status ? { status: query.status } : {};
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        select: backofficeOrderSelect,
      }),
      this.prisma.order.count({ where }),
    ]);
    return PageDto.of(
      rows.map((row) => toDto(BackofficeOrderDto, backofficeOrderData(row))),
      query,
      total,
    );
  }

  async adminGet(orderId: bigint, db: PrismaTx = this.prisma): Promise<BackofficeOrderDto> {
    const row = await db.order.findUnique({
      where: { id: orderId },
      select: backofficeOrderSelect,
    });
    if (!row) throw AppException.notFound('We could not find that order.');
    return toDto(BackofficeOrderDto, backofficeOrderData(row));
  }

  /**
   * The team confirms a payment received outside a gateway (bank transfer,
   * cash, ...). The amount must equal the order total; the order becomes
   * paid and the student is enrolled. Late payments of expired orders are
   * accepted.
   */
  async recordPayment(orderId: bigint, dto: RecordPaymentDto): Promise<BackofficeOrderDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT order_id FROM orders WHERE order_id = ${orderId} FOR UPDATE`;
      const order = await tx.order.findUnique({ where: { id: orderId }, select: orderSelect });
      if (!order) throw AppException.notFound('We could not find that order.');
      if (!PAYABLE_STATUSES.includes(order.status)) {
        throw AppException.conflict(
          ErrorCode.ORDER_NOT_PAYABLE,
          `This order is ${order.status.toLowerCase()} and cannot take a payment.`,
        );
      }
      const total = new Prisma.Decimal(orderData(order).total);
      if (!total.equals(new Prisma.Decimal(dto.amount))) {
        throw AppException.unprocessable(
          ErrorCode.PAYMENT_AMOUNT_MISMATCH,
          `The payment must equal the order total (${CURRENCY} ${total.toFixed(2)}).`,
          { expected: total.toNumber() },
        );
      }
      const now = new Date();
      await tx.payment.create({
        data: {
          orderId,
          provider: dto.provider,
          providerReference: dto.providerReference ?? null,
          amount: dto.amount,
          status: PaymentStatus.SUCCEEDED,
          completedAt: now,
        },
      });
      await this.markPaid(tx, orderId, now);
      this.logger.log(`Order ${orderId} paid (${dto.provider})`);
      return this.adminGet(orderId, tx);
    });
  }

  /**
   * Records a refund. Once the whole payment is refunded the order becomes
   * REFUNDED, the student loses access and the income leaves the tutor's
   * earnings.
   */
  async refund(
    adminId: bigint,
    paymentId: bigint,
    dto: CreateRefundDto,
  ): Promise<BackofficeOrderDto> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT payment_id FROM payments WHERE payment_id = ${paymentId} FOR UPDATE`;
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
        select: {
          orderId: true,
          amount: true,
          status: true,
          refunds: { select: { amount: true } },
        },
      });
      if (!payment) throw AppException.notFound('We could not find that payment.');
      if (payment.status !== PaymentStatus.SUCCEEDED) {
        throw AppException.conflict(
          ErrorCode.REFUND_NOT_ALLOWED,
          'Only a successful payment can be refunded.',
        );
      }
      const refunded = sumDecimals(payment.refunds.map((refund) => refund.amount));
      const remaining = payment.amount.sub(refunded);
      const amount = new Prisma.Decimal(dto.amount);
      if (amount.gt(remaining)) {
        throw AppException.conflict(
          ErrorCode.REFUND_NOT_ALLOWED,
          `At most ${CURRENCY} ${remaining.toFixed(2)} of this payment can still be refunded.`,
        );
      }
      const admin = await tx.user.findUnique({ where: { id: adminId }, select: { email: true } });
      await tx.refund.create({
        data: {
          paymentId,
          amount,
          reason: dto.reason,
          providerReference: dto.providerReference ?? null,
          refundedBy: admin?.email ?? `admin:${adminId}`,
        },
      });
      if (amount.equals(remaining)) {
        const now = new Date();
        await tx.order.update({
          where: { id: payment.orderId },
          data: { status: OrderStatus.REFUNDED, closedAt: now },
        });
        await tx.enrolment.updateMany({
          where: { orderId: payment.orderId, status: EnrolmentStatus.ACTIVE },
          data: { status: EnrolmentStatus.UNENROLLED, unenrolledAt: now },
        });
      }
      this.logger.log(`Refund on payment ${paymentId} (order ${payment.orderId})`);
      return this.adminGet(payment.orderId, tx);
    });
  }

  // -------------------------------------------------------------------------

  /** Marks the order paid, records the promo redemption and enrols the student. */
  private async markPaid(tx: PrismaTx, orderId: bigint, at: Date = new Date()): Promise<void> {
    const order = await tx.order.update({
      where: { id: orderId },
      data: { status: OrderStatus.PAID, paidAt: at, closedAt: at },
      select: { studentId: true, promoCodeId: true, items: { select: { courseId: true } } },
    });
    if (order.promoCodeId !== null) {
      await tx.promoCodeRedemption.create({
        data: {
          orderId,
          promoCodeId: order.promoCodeId,
          studentId: order.studentId,
          redeemedAt: at,
        },
      });
    }
    for (const { courseId } of order.items) {
      const existing = await tx.enrolment.findUnique({
        where: { studentId_courseId: { studentId: order.studentId, courseId } },
        select: { id: true },
      });
      if (existing) {
        await tx.enrolment.update({
          where: { id: existing.id },
          data: { status: EnrolmentStatus.ACTIVE, unenrolledAt: null, orderId },
        });
        await this.completion.recompute(existing.id, tx);
      } else {
        await tx.enrolment.create({ data: { studentId: order.studentId, courseId, orderId } });
      }
    }
  }

  private quoteData(quote: Quote) {
    return {
      ...totals(quote.lines),
      promoCode: quote.promo?.code ?? null,
      items: quote.lines.map((line) => ({
        courseId: line.courseId,
        title: line.title,
        listPrice: line.listPrice.toNumber(),
        saleDiscount: line.saleDiscount.toNumber(),
        promoDiscount: line.promoDiscount.toNumber(),
        finalAmount: line.finalAmount.toNumber(),
      })),
    };
  }

  /** Prices the requested courses for the student, with every rule checked. */
  private async priceCourses(
    db: PrismaTx,
    studentId: bigint,
    dto: OrderRequestDto,
  ): Promise<Quote> {
    const courseIds = dto.courseIds.map((id) => BigInt(id));
    const courses = await db.course.findMany({
      where: { id: { in: courseIds }, ...catalogueCourseWhere },
      select: { id: true, tutorId: true, title: true },
    });
    if (courses.length !== courseIds.length) {
      throw AppException.notFound('Some of these courses are not available.');
    }

    const owned = await db.enrolment.findMany({
      where: { studentId, courseId: { in: courseIds } },
      select: { courseId: true },
    });
    if (owned.length > 0) {
      throw AppException.conflict(
        ErrorCode.COURSE_ALREADY_OWNED,
        'You already have access to some of these courses. Open them from My courses.',
        { courseIds: owned.map((row) => row.courseId.toString()) },
      );
    }

    const now = new Date();
    const [prices, sales] = await Promise.all([
      this.pricing.currentPrices(courseIds, db, now),
      this.pricing.activeSales(courseIds, db, now),
    ]);
    const free = courses.filter((course) => !(prices.get(course.id) ?? ZERO).gt(0));
    if (free.length > 0) {
      throw AppException.conflict(
        ErrorCode.COURSE_IS_FREE,
        'Some of these courses are free: enrol in them directly.',
        { courseIds: free.map((course) => course.id.toString()) },
      );
    }

    const promo = dto.promoCode ? await this.loadPromo(db, studentId, dto.promoCode, now) : null;
    const lines = courses.map((course) => {
      const sale = sales.get(course.id);
      return {
        courseId: course.id,
        title: course.title,
        ...priceLine(
          course,
          prices.get(course.id) ?? ZERO,
          sale ? toSaleRule(sale) : null,
          promo?.rule ?? null,
        ),
      };
    });
    if (promo && !lines.some((line) => line.promoApplied)) {
      throw AppException.unprocessable(
        ErrorCode.PROMO_CODE_NOT_APPLICABLE,
        'This promo code does not apply to these courses.',
      );
    }
    return { lines, promo: promo ? { id: promo.id, code: promo.code } : null };
  }

  private async loadPromo(db: PrismaTx, studentId: bigint, code: string, now: Date) {
    const promo = await db.promoCode.findUnique({
      where: { code },
      select: {
        id: true,
        code: true,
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
        courses: { select: { courseId: true } },
      },
    });
    if (
      !promo ||
      !promo.isActive ||
      promo.startsAt > now ||
      (promo.endsAt && promo.endsAt <= now)
    ) {
      throw AppException.unprocessable(
        ErrorCode.PROMO_CODE_INVALID,
        'This promo code is not valid or has expired.',
      );
    }
    const [used, usedByStudent] = await Promise.all([
      promo.maxRedemptions !== null
        ? db.promoCodeRedemption.count({ where: { promoCodeId: promo.id } })
        : Promise.resolve(0),
      db.promoCodeRedemption.count({ where: { promoCodeId: promo.id, studentId } }),
    ]);
    if (promo.maxRedemptions !== null && used >= promo.maxRedemptions) {
      throw AppException.unprocessable(
        ErrorCode.PROMO_CODE_EXHAUSTED,
        'This promo code has been used up.',
      );
    }
    if (usedByStudent >= promo.maxPerStudent) {
      throw AppException.unprocessable(
        ErrorCode.PROMO_CODE_EXHAUSTED,
        'You have already used this promo code.',
      );
    }
    const rule: PromoRule = {
      discountType: promo.discountType,
      value: promo.value,
      tutorId: promo.tutorId,
      scope: promo.scope,
      appliesToSaleItems: promo.appliesToSaleItems,
      courseIds: new Set(promo.courses.map((course) => course.courseId)),
    };
    return { id: promo.id, code: promo.code, rule };
  }
}
