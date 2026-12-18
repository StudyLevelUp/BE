import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
import { ExposeId, ExposeNested, ExposeNullableId } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import {
  CourseStatus,
  DiscountType,
  OrderStatus,
  PaymentProvider,
  PaymentStatus,
  PromoScope,
} from '../../../generated/prisma/enums';
import { SubjectDto } from '../../subjects/dto/reference.dto';
import { MAX_COURSE_PRICE } from '../pricing-math';

export const ID_PATTERN = /^[1-9][0-9]{0,18}$/;
export const PROMO_CODE_PATTERN = /^[A-Za-z0-9_-]{3,40}$/;
const MAX_ORDER_COURSES = 10;

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;
const trimUpper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

const Money = (description?: string) =>
  ApiProperty({ type: Number, example: 2500, description: description ?? 'LKR' });

// ---------------------------------------------------------------------------
// Course prices (tutor) and public prices
// ---------------------------------------------------------------------------

export class SetCoursePriceDto {
  @ApiProperty({
    example: 2500,
    minimum: 0,
    maximum: MAX_COURSE_PRICE,
    description: 'List price in LKR, up to two decimals. 0 makes the course free.',
  })
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(MAX_COURSE_PRICE)
  amount!: number;
}

/** A sale on one course, set by the team. */
export class SaleDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ nullable: true, type: String }) @Expose() label!: string | null;
  @ApiProperty({ enum: DiscountType }) @Expose() discountType!: DiscountType;
  @ApiProperty({ description: 'Percent (1-100) or LKR' }) @Expose() value!: number;
  @ApiProperty() @Expose() startsAt!: Date;
  @ApiProperty() @Expose() endsAt!: Date;
}

export class PriceHistoryEntryDto {
  @Money() @Expose() amount!: number;
  @ApiProperty() @Expose() validFrom!: Date;
  @ApiProperty({ nullable: true, type: Date, description: 'null: the current price' })
  @Expose()
  validTo!: Date | null;
}

/** Everything the tutor's price editor shows. */
export class CoursePricingDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty({ example: 'LKR' }) @Expose() currency!: string;
  @Money('Current list price; 0 when free or never set') @Expose() amount!: number;
  @ApiProperty() @Expose() isFree!: boolean;
  @ApiProperty({ description: 'False until the tutor sets a price' }) @Expose() priceSet!: boolean;
  @ApiProperty({ nullable: true, type: Date }) @Expose() validFrom!: Date | null;
  @ApiProperty({ type: SaleDto, nullable: true, description: 'Sale running now' })
  @ExposeNested(() => SaleDto)
  activeSale!: SaleDto | null;
  @Money('What a student pays now before promo codes') @Expose() effectivePrice!: number;
  @ApiProperty({ type: [SaleDto], description: 'Sales that have not started yet' })
  @ExposeNested(() => SaleDto)
  upcomingSales!: SaleDto[];
  @ApiProperty({ type: [PriceHistoryEntryDto], description: 'Newest first' })
  @ExposeNested(() => PriceHistoryEntryDto)
  history!: PriceHistoryEntryDto[];
}

/** The price shown on a catalogue course page. */
export class PublicCoursePricingDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty({ example: 'LKR' }) @Expose() currency!: string;
  @Money() @Expose() listPrice!: number;
  @ApiProperty() @Expose() isFree!: boolean;
  @ApiProperty({ type: SaleDto, nullable: true })
  @ExposeNested(() => SaleDto)
  sale!: SaleDto | null;
  @Money('Price after the sale') @Expose() price!: number;
}

// ---------------------------------------------------------------------------
// Tutor earnings
// ---------------------------------------------------------------------------

export class EarningsQueryDto {
  @ApiPropertyOptional({
    example: 2026,
    description: 'Year of the monthly chart; default: this year',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  year?: number;
}

export class PeriodIncomeDto {
  @Money() @Expose() income!: number;
  @ApiProperty({ description: 'Courses sold' }) @Expose() sales!: number;
}

export class MonthlyIncomeDto extends PeriodIncomeDto {
  @ApiProperty({ minimum: 1, maximum: 12 }) @Expose() month!: number;
}

export class CourseEarningsDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ enum: CourseStatus }) @Expose() status!: CourseStatus;
  @ApiProperty({ nullable: true, type: String }) @Expose() thumbnailUrl!: string | null;
  @ApiProperty({ type: SubjectDto }) @ExposeNested(() => SubjectDto) subject!: SubjectDto;
  @Money('Current list price') @Expose() currentPrice!: number;
  @ApiProperty({ description: 'All-time sales' }) @Expose() sales!: number;
  @Money('All-time income') @Expose() income!: number;
  @ApiProperty({ description: 'Sales in the selected year' }) @Expose() yearSales!: number;
  @Money('Income in the selected year') @Expose() yearIncome!: number;
}

/**
 * Tutor income from paid orders (refunded orders excluded), by Sri Lankan
 * calendar month. Amounts are what students paid, after discounts.
 */
export class TutorEarningsDto {
  @ApiProperty({ example: 'LKR' }) @Expose() currency!: string;
  @ApiProperty({ description: 'Year of `monthly` and of the per-course year figures' })
  @Expose()
  year!: number;
  @ApiProperty({ type: [Number], description: 'Years with sales, plus this year, newest first' })
  @Expose()
  availableYears!: number[];
  @ApiProperty({ type: PeriodIncomeDto })
  @ExposeNested(() => PeriodIncomeDto)
  thisMonth!: PeriodIncomeDto;
  @ApiProperty({ type: PeriodIncomeDto })
  @ExposeNested(() => PeriodIncomeDto)
  lastMonth!: PeriodIncomeDto;
  @ApiProperty({ type: PeriodIncomeDto })
  @ExposeNested(() => PeriodIncomeDto)
  thisYear!: PeriodIncomeDto;
  @ApiProperty({ type: PeriodIncomeDto })
  @ExposeNested(() => PeriodIncomeDto)
  lastYear!: PeriodIncomeDto;
  @ApiProperty({ type: PeriodIncomeDto })
  @ExposeNested(() => PeriodIncomeDto)
  allTime!: PeriodIncomeDto;
  @ApiProperty({ type: PeriodIncomeDto, description: 'Total of the selected year' })
  @ExposeNested(() => PeriodIncomeDto)
  selectedYear!: PeriodIncomeDto;
  @ApiProperty({ type: [MonthlyIncomeDto], description: 'Always 12 entries, January first' })
  @ExposeNested(() => MonthlyIncomeDto)
  monthly!: MonthlyIncomeDto[];
  @ApiProperty({ type: [CourseEarningsDto], description: 'Every course, highest income first' })
  @ExposeNested(() => CourseEarningsDto)
  courses!: CourseEarningsDto[];
}

// ---------------------------------------------------------------------------
// Sale discounts and promo codes (back office)
// ---------------------------------------------------------------------------

export class CreateCourseDiscountDto {
  @ApiPropertyOptional({ example: 'Avurudu sale', maxLength: 100, nullable: true })
  @IsOptional()
  @IsSafeText(1, 100)
  label?: string | null;

  @ApiProperty({ enum: DiscountType }) @IsEnum(DiscountType) discountType!: DiscountType;

  @ApiProperty({ example: 20, description: 'Percent (1-100) or LKR' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_COURSE_PRICE)
  value!: number;

  @ApiProperty() @Type(() => Date) @IsDate() startsAt!: Date;
  @ApiProperty() @Type(() => Date) @IsDate() endsAt!: Date;
}

export class UpdateCourseDiscountDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsSafeText(1, 100) label?: string | null;
  @ApiPropertyOptional({ enum: DiscountType })
  @IsOptional()
  @IsEnum(DiscountType)
  discountType?: DiscountType;
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_COURSE_PRICE)
  value?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Date) @IsDate() startsAt?: Date;
  @ApiPropertyOptional() @IsOptional() @Type(() => Date) @IsDate() endsAt?: Date;
}

export class CourseDiscountDto extends SaleDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() courseTitle!: string;
  @ApiProperty() @Expose() createdAt!: Date;
}

export class CreatePromoCodeDto {
  @ApiProperty({ example: 'AL2027', description: 'Letters, digits, - and _; stored upper-case' })
  @Transform(trimUpper)
  @Matches(PROMO_CODE_PATTERN)
  code!: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 200 })
  @IsOptional()
  @IsSafeText(1, 200)
  description?: string | null;

  @ApiPropertyOptional({
    example: '3',
    nullable: true,
    description: "Only this tutor's courses; omit for a platform-wide code",
  })
  @IsOptional()
  @Matches(ID_PATTERN)
  tutorId?: string | null;

  @ApiProperty({ enum: DiscountType }) @IsEnum(DiscountType) discountType!: DiscountType;

  @ApiProperty({ example: 10, description: 'Percent (1-100) or LKR off each eligible course' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_COURSE_PRICE)
  value!: number;

  @ApiPropertyOptional({ enum: PromoScope, default: PromoScope.SELECTED_COURSES })
  @IsOptional()
  @IsEnum(PromoScope)
  scope?: PromoScope;

  @ApiPropertyOptional({ type: [String], description: 'Required for SELECTED_COURSES' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @Matches(ID_PATTERN, { each: true })
  courseIds?: string[];

  @ApiPropertyOptional({ default: true, description: 'Also usable on courses already on sale' })
  @IsOptional()
  @IsBoolean()
  appliesToSaleItems?: boolean;

  @ApiPropertyOptional({ description: 'Default: now' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  startsAt?: Date;

  @ApiPropertyOptional({ nullable: true, type: Date, description: 'null: no end' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endsAt?: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Number, description: 'null: unlimited' })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxRedemptions?: number | null;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  maxPerStudent?: number;

  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() isActive?: boolean;
}

/** Everything but the code itself can change; `courseIds` replaces the list. */
export class UpdatePromoCodeDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsSafeText(1, 200) description?:
    string | null;
  @ApiPropertyOptional({ enum: DiscountType })
  @IsOptional()
  @IsEnum(DiscountType)
  discountType?: DiscountType;
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_COURSE_PRICE)
  value?: number;
  @ApiPropertyOptional({ enum: PromoScope }) @IsOptional() @IsEnum(PromoScope) scope?: PromoScope;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @Matches(ID_PATTERN, { each: true })
  courseIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() appliesToSaleItems?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Date) @IsDate() startsAt?: Date;
  @ApiPropertyOptional({ nullable: true, type: Date })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endsAt?: Date | null;
  @ApiPropertyOptional({ nullable: true, type: Number })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxRedemptions?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) maxPerStudent?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PromoCodeQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Part of the code' })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{1,40}$/)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  active?: boolean;
}

export class PromoCodeDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() code!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() description!: string | null;
  @ExposeNullableId('null: platform-wide') tutorId!: bigint | null;
  @ApiProperty({ enum: DiscountType }) @Expose() discountType!: DiscountType;
  @ApiProperty() @Expose() value!: number;
  @ApiProperty({ enum: PromoScope }) @Expose() scope!: PromoScope;
  @ApiProperty({ type: [String] }) @Expose() courseIds!: string[];
  @ApiProperty() @Expose() appliesToSaleItems!: boolean;
  @ApiProperty() @Expose() startsAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) @Expose() endsAt!: Date | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() maxRedemptions!: number | null;
  @ApiProperty() @Expose() maxPerStudent!: number;
  @ApiProperty() @Expose() isActive!: boolean;
  @ApiProperty({ description: 'Paid orders that used the code' })
  @Expose()
  redemptionCount!: number;
  @ApiProperty() @Expose() createdAt!: Date;
}

// ---------------------------------------------------------------------------
// Orders (student) and payments (back office)
// ---------------------------------------------------------------------------

export class OrderRequestDto {
  @ApiProperty({ type: [String], example: ['12'], maxItems: MAX_ORDER_COURSES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_COURSES)
  @ArrayUnique()
  @Matches(ID_PATTERN, { each: true })
  courseIds!: string[];

  @ApiPropertyOptional({ example: 'AL2027' })
  @IsOptional()
  @Transform(trimUpper)
  @Matches(PROMO_CODE_PATTERN, { message: 'This promo code is not valid.' })
  promoCode?: string;
}

export class OrderLineDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() title!: string;
  @Money() @Expose() listPrice!: number;
  @Money() @Expose() saleDiscount!: number;
  @Money() @Expose() promoDiscount!: number;
  @Money() @Expose() finalAmount!: number;
}

export class OrderTotalsDto {
  @ApiProperty({ example: 'LKR' }) @Expose() currency!: string;
  @Money() @Expose() subtotal!: number;
  @Money() @Expose() saleDiscount!: number;
  @Money() @Expose() promoDiscount!: number;
  @Money() @Expose() total!: number;
}

export class OrderQuoteDto extends OrderTotalsDto {
  @ApiProperty({ type: [OrderLineDto] }) @ExposeNested(() => OrderLineDto) items!: OrderLineDto[];
  @ApiProperty({ nullable: true, type: String }) @Expose() promoCode!: string | null;
}

export class OrderDto extends OrderQuoteDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ enum: OrderStatus }) @Expose() status!: OrderStatus;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty({ description: 'A pending order must be paid by then' }) @Expose() expiresAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) @Expose() paidAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) @Expose() closedAt!: Date | null;
}

export class RefundDto {
  @ExposeId() id!: bigint;
  @Money() @Expose() amount!: number;
  @ApiProperty() @Expose() reason!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() providerReference!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() refundedBy!: string | null;
  @ApiProperty() @Expose() createdAt!: Date;
}

export class PaymentDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ enum: PaymentProvider }) @Expose() provider!: PaymentProvider;
  @ApiProperty({ nullable: true, type: String }) @Expose() providerReference!: string | null;
  @Money() @Expose() amount!: number;
  @ApiProperty({ enum: PaymentStatus }) @Expose() status!: PaymentStatus;
  @ApiProperty({ nullable: true, type: String }) @Expose() failureReason!: string | null;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) @Expose() completedAt!: Date | null;
  @ApiProperty({ type: [RefundDto] }) @ExposeNested(() => RefundDto) refunds!: RefundDto[];
}

export class OrderStudentDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() fullName!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() phone!: string | null;
}

export class BackofficeOrderDto extends OrderDto {
  @ApiProperty({ type: OrderStudentDto })
  @ExposeNested(() => OrderStudentDto)
  student!: OrderStudentDto;
  @ApiProperty({ type: [PaymentDto] }) @ExposeNested(() => PaymentDto) payments!: PaymentDto[];
}

export class OrderListQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: OrderStatus })
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;
}

/** A payment the team confirmed outside a gateway (bank transfer, cash, ...). */
export class RecordPaymentDto {
  @ApiProperty({ enum: PaymentProvider, example: PaymentProvider.BANK_TRANSFER })
  @IsEnum(PaymentProvider)
  provider!: PaymentProvider;

  @ApiProperty({ example: 2000, description: 'Must equal the order total' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount!: number;

  @ApiPropertyOptional({ example: 'BOC-2026-12-18-0042', maxLength: 120 })
  @IsOptional()
  @IsSafeText(1, 120)
  providerReference?: string;
}

export class CreateRefundDto {
  @ApiProperty({ example: 2000 }) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) amount!: number;
  @ApiProperty({ maxLength: 500 }) @IsSafeText(3, 500) reason!: string;
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsSafeText(1, 120)
  providerReference?: string;
}
