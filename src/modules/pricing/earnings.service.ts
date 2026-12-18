import { Injectable } from '@nestjs/common';
import { toDto } from '../../common/serialization/serialization';
import { colomboDateString } from '../../common/utils/dates';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MediaUrlService } from '../media/media-url.service';
import { CoursePricingService } from './course-pricing.service';
import { TutorEarningsDto } from './dto/pricing.dto';
import { CURRENCY } from './pricing-math';

interface SalesRow {
  year: number;
  month: number;
  courseId: bigint;
  sales: number;
  income: Prisma.Decimal;
}

interface Bucket {
  income: Prisma.Decimal;
  sales: number;
}

const emptyBucket = (): Bucket => ({ income: new Prisma.Decimal(0), sales: 0 });

function add(bucket: Bucket, row: Pick<SalesRow, 'income' | 'sales'>): void {
  bucket.income = bucket.income.add(row.income);
  bucket.sales += row.sales;
}

const out = (bucket: Bucket) => ({ income: bucket.income.toNumber(), sales: bucket.sales });

/**
 * Tutor income (dashboard): what students paid for the tutor's courses in
 * paid orders, after sale and promo discounts. Refunded orders drop out.
 * Months are Sri Lankan calendar months.
 */
@Injectable()
export class EarningsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: CoursePricingService,
    private readonly mediaUrls: MediaUrlService,
  ) {}

  async summary(tutorId: bigint, requestedYear?: number): Promise<TutorEarningsDto> {
    const [nowYear, nowMonth] = colomboDateString().split('-').map(Number) as [number, number];
    const year = requestedYear ?? nowYear;
    const lastMonthYear = nowMonth === 1 ? nowYear - 1 : nowYear;
    const lastMonth = nowMonth === 1 ? 12 : nowMonth - 1;

    const [rows, courses] = await Promise.all([
      this.prisma.$queryRaw<SalesRow[]>`
        SELECT EXTRACT(YEAR FROM o.paid_at AT TIME ZONE 'Asia/Colombo')::int AS year,
               EXTRACT(MONTH FROM o.paid_at AT TIME ZONE 'Asia/Colombo')::int AS month,
               oi.course_id AS "courseId",
               COUNT(*)::int AS sales,
               COALESCE(SUM(oi.final_amount), 0) AS income
        FROM order_items oi
        JOIN orders o ON o.order_id = oi.order_id AND o.status = 'paid'
        JOIN courses c ON c.course_id = oi.course_id
        WHERE c.tutor_id = ${tutorId}
        GROUP BY 1, 2, 3`,
      this.prisma.course.findMany({
        where: { tutorId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          title: true,
          status: true,
          thumbnailFile: { select: { storageKey: true } },
          subject: true,
        },
      }),
    ]);

    const thisMonth = emptyBucket();
    const previousMonth = emptyBucket();
    const thisYear = emptyBucket();
    const lastYear = emptyBucket();
    const allTime = emptyBucket();
    const selectedYear = emptyBucket();
    const monthly = Array.from({ length: 12 }, emptyBucket);
    const byCourse = new Map<bigint, { all: Bucket; year: Bucket }>();
    const years = new Set<number>([nowYear]);

    for (const row of rows) {
      years.add(row.year);
      add(allTime, row);
      if (row.year === nowYear) add(thisYear, row);
      if (row.year === nowYear - 1) add(lastYear, row);
      if (row.year === nowYear && row.month === nowMonth) add(thisMonth, row);
      if (row.year === lastMonthYear && row.month === lastMonth) add(previousMonth, row);
      const course = byCourse.get(row.courseId) ?? { all: emptyBucket(), year: emptyBucket() };
      add(course.all, row);
      if (row.year === year) {
        add(selectedYear, row);
        add(monthly[row.month - 1], row);
        add(course.year, row);
      }
      byCourse.set(row.courseId, course);
    }

    const prices = await this.pricing.currentPrices(courses.map((course) => course.id));
    const courseRows = await Promise.all(
      courses.map(async (course) => {
        const stats = byCourse.get(course.id) ?? { all: emptyBucket(), year: emptyBucket() };
        return {
          courseId: course.id,
          title: course.title,
          status: course.status,
          thumbnailUrl: await this.mediaUrls.viewUrl(course.thumbnailFile),
          subject: course.subject,
          currentPrice: prices.get(course.id)?.toNumber() ?? 0,
          sales: stats.all.sales,
          income: stats.all.income.toNumber(),
          yearSales: stats.year.sales,
          yearIncome: stats.year.income.toNumber(),
        };
      }),
    );
    courseRows.sort((a, b) => b.income - a.income || b.sales - a.sales);

    return toDto(TutorEarningsDto, {
      currency: CURRENCY,
      year,
      availableYears: [...years].sort((a, b) => b - a),
      thisMonth: out(thisMonth),
      lastMonth: out(previousMonth),
      thisYear: out(thisYear),
      lastYear: out(lastYear),
      allTime: out(allTime),
      selectedYear: out(selectedYear),
      monthly: monthly.map((bucket, index) => ({ month: index + 1, ...out(bucket) })),
      courses: courseRows,
    });
  }
}
