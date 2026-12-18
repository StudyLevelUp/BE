-- =============================================================================
-- Pricing and payments: course prices (tutor), sale discounts and promo codes
-- (team), orders, order items, promo redemptions, payments and refunds, plus
-- enrolments.order_id (null = free course, or enrolled before pricing).
--
-- Generated from schema.prisma with `prisma migrate diff`, then completed by
-- hand with what Prisma cannot express (bottom of this file):
--   * order_items.final_amount as a GENERATED column,
--   * CHECK constraints on amounts, percentages and periods,
--   * EXCLUDE constraints: one price and one sale per course at any instant
--     (needs btree_gist).
-- =============================================================================

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "btree_gist";

-- CreateEnum
CREATE TYPE "discount_type" AS ENUM ('percent', 'fixed_amount');

-- CreateEnum
CREATE TYPE "promo_scope" AS ENUM ('all_courses', 'selected_courses');

-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('pending', 'paid', 'failed', 'cancelled', 'refunded');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('initiated', 'succeeded', 'failed');

-- CreateEnum
CREATE TYPE "payment_provider" AS ENUM ('payhere', 'card', 'bank_transfer', 'manual');

-- AlterTable
ALTER TABLE "enrolments" ADD COLUMN     "order_id" BIGINT;

-- CreateTable
CREATE TABLE "course_prices" (
    "price_id" BIGSERIAL NOT NULL,
    "course_id" BIGINT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "valid_from" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "valid_to" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "course_prices_pkey" PRIMARY KEY ("price_id")
);

-- CreateTable
CREATE TABLE "course_discounts" (
    "discount_id" BIGSERIAL NOT NULL,
    "course_id" BIGINT NOT NULL,
    "label" VARCHAR(100),
    "discount_type" "discount_type" NOT NULL,
    "value" DECIMAL(12,2) NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "course_discounts_pkey" PRIMARY KEY ("discount_id")
);

-- CreateTable
CREATE TABLE "promo_codes" (
    "promo_code_id" BIGSERIAL NOT NULL,
    "code" CITEXT NOT NULL,
    "description" VARCHAR(200),
    "tutor_id" BIGINT,
    "discount_type" "discount_type" NOT NULL,
    "value" DECIMAL(12,2) NOT NULL,
    "scope" "promo_scope" NOT NULL DEFAULT 'selected_courses',
    "applies_to_sale_items" BOOLEAN NOT NULL DEFAULT true,
    "starts_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ends_at" TIMESTAMPTZ(6),
    "max_redemptions" INTEGER,
    "max_per_student" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("promo_code_id")
);

-- CreateTable
CREATE TABLE "promo_code_courses" (
    "promo_code_id" BIGINT NOT NULL,
    "course_id" BIGINT NOT NULL,

    CONSTRAINT "promo_code_courses_pkey" PRIMARY KEY ("promo_code_id","course_id")
);

-- CreateTable
CREATE TABLE "orders" (
    "order_id" BIGSERIAL NOT NULL,
    "student_id" BIGINT NOT NULL,
    "promo_code_id" BIGINT,
    "status" "order_status" NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL DEFAULT (now() + '00:30:00'::interval),
    "paid_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),

    CONSTRAINT "orders_pkey" PRIMARY KEY ("order_id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "order_id" BIGINT NOT NULL,
    "course_id" BIGINT NOT NULL,
    "list_price" DECIMAL(12,2) NOT NULL,
    "sale_discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "promo_discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discount_id" BIGINT,
    "final_amount" DECIMAL(12,2) GENERATED ALWAYS AS ("list_price" - "sale_discount" - "promo_discount") STORED,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("order_id","course_id")
);

-- CreateTable
CREATE TABLE "promo_code_redemptions" (
    "order_id" BIGINT NOT NULL,
    "promo_code_id" BIGINT NOT NULL,
    "student_id" BIGINT NOT NULL,
    "redeemed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_code_redemptions_pkey" PRIMARY KEY ("order_id")
);

-- CreateTable
CREATE TABLE "payments" (
    "payment_id" BIGSERIAL NOT NULL,
    "order_id" BIGINT NOT NULL,
    "provider" "payment_provider" NOT NULL,
    "provider_reference" VARCHAR(120),
    "amount" DECIMAL(12,2) NOT NULL,
    "status" "payment_status" NOT NULL DEFAULT 'initiated',
    "failure_reason" TEXT,
    "gateway_payload" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "payments_pkey" PRIMARY KEY ("payment_id")
);

-- CreateTable
CREATE TABLE "refunds" (
    "refund_id" BIGSERIAL NOT NULL,
    "payment_id" BIGINT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "provider_reference" VARCHAR(120),
    "refunded_by" VARCHAR(120),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("refund_id")
);

-- CreateIndex
CREATE INDEX "course_prices_course_id_idx" ON "course_prices"("course_id");

-- CreateIndex
CREATE INDEX "course_discounts_course_id_idx" ON "course_discounts"("course_id");

-- CreateIndex
CREATE UNIQUE INDEX "promo_codes_code_key" ON "promo_codes"("code");

-- CreateIndex
CREATE INDEX "promo_code_courses_course_id_idx" ON "promo_code_courses"("course_id");

-- CreateIndex
CREATE INDEX "orders_student_id_created_at_idx" ON "orders"("student_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_status_paid_idx" ON "orders"("status", "paid_at");

-- CreateIndex
CREATE INDEX "order_items_course_id_idx" ON "order_items"("course_id");

-- CreateIndex
CREATE INDEX "promo_code_redemptions_promo_code_id_student_id_idx" ON "promo_code_redemptions"("promo_code_id", "student_id");

-- CreateIndex
CREATE INDEX "payments_order_id_idx" ON "payments"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_provider_reference_key" ON "payments"("provider", "provider_reference");

-- CreateIndex
CREATE UNIQUE INDEX "payments_one_success" ON "payments"("order_id") WHERE (status = 'succeeded');

-- CreateIndex
CREATE INDEX "refunds_payment_id_idx" ON "refunds"("payment_id");

-- CreateIndex
CREATE INDEX "enrolments_order_id_idx" ON "enrolments"("order_id");

-- AddForeignKey
ALTER TABLE "enrolments" ADD CONSTRAINT "enrolments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "course_prices" ADD CONSTRAINT "course_prices_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("course_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "course_discounts" ADD CONSTRAINT "course_discounts_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("course_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_tutor_id_fkey" FOREIGN KEY ("tutor_id") REFERENCES "tutor_profiles"("tutor_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "promo_code_courses" ADD CONSTRAINT "promo_code_courses_promo_code_id_fkey" FOREIGN KEY ("promo_code_id") REFERENCES "promo_codes"("promo_code_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "promo_code_courses" ADD CONSTRAINT "promo_code_courses_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("course_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("student_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_promo_code_id_fkey" FOREIGN KEY ("promo_code_id") REFERENCES "promo_codes"("promo_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("course_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_discount_id_fkey" FOREIGN KEY ("discount_id") REFERENCES "course_discounts"("discount_id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "promo_code_redemptions" ADD CONSTRAINT "promo_code_redemptions_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "promo_code_redemptions" ADD CONSTRAINT "promo_code_redemptions_promo_code_id_fkey" FOREIGN KEY ("promo_code_id") REFERENCES "promo_codes"("promo_code_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "promo_code_redemptions" ADD CONSTRAINT "promo_code_redemptions_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("student_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("order_id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("payment_id") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- =============================================================================
-- Hand-written constraints
-- =============================================================================

-- Prices: non-negative, and periods that do not overlap for one course.
ALTER TABLE "course_prices"
  ADD CONSTRAINT "course_prices_amount_check" CHECK ("amount" >= 0),
  ADD CONSTRAINT "course_prices_period_check" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from"),
  ADD CONSTRAINT "course_prices_no_overlap" EXCLUDE USING gist (
    "course_id" WITH =,
    tstzrange("valid_from", "valid_to", '[)') WITH &&
  );

-- Sale discounts: a positive value, at most 100 %, a real period, and one sale
-- per course at any instant.
ALTER TABLE "course_discounts"
  ADD CONSTRAINT "course_discounts_value_check" CHECK (
    "value" > 0 AND ("discount_type" <> 'percent' OR "value" <= 100)
  ),
  ADD CONSTRAINT "course_discounts_period_check" CHECK ("ends_at" > "starts_at"),
  ADD CONSTRAINT "course_discounts_no_overlap" EXCLUDE USING gist (
    "course_id" WITH =,
    tstzrange("starts_at", "ends_at", '[)') WITH &&
  );

ALTER TABLE "promo_codes"
  ADD CONSTRAINT "promo_codes_code_check" CHECK ("code" ~ '^[A-Za-z0-9_-]{3,40}$'),
  ADD CONSTRAINT "promo_codes_value_check" CHECK (
    "value" > 0 AND ("discount_type" <> 'percent' OR "value" <= 100)
  ),
  ADD CONSTRAINT "promo_codes_period_check" CHECK ("ends_at" IS NULL OR "ends_at" > "starts_at"),
  ADD CONSTRAINT "promo_codes_max_redemptions_check" CHECK ("max_redemptions" IS NULL OR "max_redemptions" > 0),
  ADD CONSTRAINT "promo_codes_max_per_student_check" CHECK ("max_per_student" > 0);

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_paid_at_check" CHECK ("status" <> 'paid' OR "paid_at" IS NOT NULL);

-- An item never costs less than nothing.
ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_amounts_check" CHECK (
    "list_price" >= 0 AND "sale_discount" >= 0 AND "promo_discount" >= 0
    AND "sale_discount" + "promo_discount" <= "list_price"
  );

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_amount_check" CHECK ("amount" >= 0);

ALTER TABLE "refunds"
  ADD CONSTRAINT "refunds_amount_check" CHECK ("amount" > 0);
