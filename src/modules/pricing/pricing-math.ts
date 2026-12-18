import { Decimal } from '@prisma/client/runtime/client';
import { DiscountType, PromoScope } from '../../generated/prisma/enums';

/** All prices are in Sri Lankan rupees, with two decimal places. */
export const CURRENCY = 'LKR';

/** Highest list price a tutor may set (Rs. 1,000,000). */
export const MAX_COURSE_PRICE = 1_000_000;

const ZERO = new Decimal(0);

export interface DiscountRule {
  discountType: DiscountType;
  value: Decimal;
}

export interface SaleRule extends DiscountRule {
  id: bigint;
}

export interface PromoRule extends DiscountRule {
  tutorId: bigint | null;
  scope: PromoScope;
  appliesToSaleItems: boolean;
  /** Course ids for `SELECTED_COURSES`. */
  courseIds: ReadonlySet<bigint>;
}

export interface PricedLine {
  listPrice: Decimal;
  saleDiscount: Decimal;
  promoDiscount: Decimal;
  finalAmount: Decimal;
  discountId: bigint | null;
  promoApplied: boolean;
}

/** Rounds half-up to cents. */
export function toCents(value: Decimal): Decimal {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/**
 * How much a discount takes off `base`: a percentage of it, or a fixed
 * amount; never more than `base` and never negative.
 */
export function discountAmount(rule: DiscountRule, base: Decimal): Decimal {
  if (base.lte(0)) return ZERO;
  const raw =
    rule.discountType === DiscountType.PERCENT ? base.mul(rule.value).div(100) : rule.value;
  return toCents(Decimal.min(Decimal.max(raw, ZERO), base));
}

/** Whether a promo code may be used on a course (ignoring dates and limits). */
export function promoCoversCourse(
  promo: PromoRule,
  course: { id: bigint; tutorId: bigint },
): boolean {
  if (promo.tutorId !== null && promo.tutorId !== course.tutorId) return false;
  return promo.scope === PromoScope.ALL_COURSES || promo.courseIds.has(course.id);
}

/**
 * Prices one course: the sale comes off the list price first, then the promo
 * code comes off what is left. A fixed-amount promo applies to each eligible
 * course, not once per order.
 */
export function priceLine(
  course: { id: bigint; tutorId: bigint },
  listPrice: Decimal,
  sale: SaleRule | null,
  promo: PromoRule | null,
): PricedLine {
  const saleDiscount = sale ? discountAmount(sale, listPrice) : ZERO;
  const afterSale = listPrice.sub(saleDiscount);
  const onSale = saleDiscount.gt(0);
  const promoApplies =
    promo !== null &&
    afterSale.gt(0) &&
    promoCoversCourse(promo, course) &&
    (promo.appliesToSaleItems || !onSale);
  const promoDiscount = promoApplies ? discountAmount(promo, afterSale) : ZERO;
  return {
    listPrice,
    saleDiscount,
    promoDiscount,
    finalAmount: afterSale.sub(promoDiscount),
    discountId: onSale && sale ? sale.id : null,
    promoApplied: promoDiscount.gt(0),
  };
}

export function sumDecimals(values: readonly Decimal[]): Decimal {
  return values.reduce((total, value) => total.add(value), ZERO);
}
