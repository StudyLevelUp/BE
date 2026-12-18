import { describe, expect, it } from 'vitest';
import { Decimal } from '@prisma/client/runtime/client';
import { DiscountType, PromoScope } from '../../generated/prisma/enums';
import { discountAmount, priceLine, type PromoRule, type SaleRule } from './pricing-math';

const d = (value: number | string) => new Decimal(value);
const course = { id: 10n, tutorId: 1n };

const promo = (overrides: Partial<PromoRule> = {}): PromoRule => ({
  discountType: DiscountType.PERCENT,
  value: d(10),
  tutorId: null,
  scope: PromoScope.ALL_COURSES,
  appliesToSaleItems: true,
  courseIds: new Set(),
  ...overrides,
});

const sale: SaleRule = { id: 5n, discountType: DiscountType.FIXED_AMOUNT, value: d(500) };

describe('discountAmount', () => {
  it('takes a percentage, rounded half-up to cents', () => {
    expect(
      discountAmount({ discountType: DiscountType.PERCENT, value: d(15) }, d('999.99')).toFixed(2),
    ).toBe('150.00');
  });

  it('never takes more than the base', () => {
    expect(
      discountAmount({ discountType: DiscountType.FIXED_AMOUNT, value: d(5000) }, d(1200)).toFixed(
        2,
      ),
    ).toBe('1200.00');
  });
});

describe('priceLine', () => {
  it('applies the sale first, then the promo to what is left', () => {
    const line = priceLine(course, d(2500), sale, promo());
    expect(line.saleDiscount.toFixed(2)).toBe('500.00');
    expect(line.promoDiscount.toFixed(2)).toBe('200.00');
    expect(line.finalAmount.toFixed(2)).toBe('1800.00');
    expect(line.discountId).toBe(5n);
    expect(line.promoApplied).toBe(true);
  });

  it('skips a promo that excludes sale items while the course is on sale', () => {
    const line = priceLine(course, d(2500), sale, promo({ appliesToSaleItems: false }));
    expect(line.promoDiscount.toFixed(2)).toBe('0.00');
    expect(line.finalAmount.toFixed(2)).toBe('2000.00');
  });

  it("skips another tutor's promo code", () => {
    const line = priceLine(course, d(2500), null, promo({ tutorId: 2n }));
    expect(line.promoApplied).toBe(false);
  });

  it('applies a selected-courses promo only to listed courses', () => {
    const listed = promo({ scope: PromoScope.SELECTED_COURSES, courseIds: new Set([10n]) });
    const unlisted = promo({ scope: PromoScope.SELECTED_COURSES, courseIds: new Set([11n]) });
    expect(priceLine(course, d(1000), null, listed).promoApplied).toBe(true);
    expect(priceLine(course, d(1000), null, unlisted).promoApplied).toBe(false);
  });

  it('can make a course free', () => {
    const line = priceLine(course, d(1000), null, promo({ value: d(100) }));
    expect(line.finalAmount.toFixed(2)).toBe('0.00');
  });
});
