import { Module } from '@nestjs/common';
import { ProgressModule } from '../progress/progress.module';
import { CoursePricingService } from './course-pricing.service';
import { EarningsService } from './earnings.service';
import { OrdersService } from './orders.service';
import { PricingAdminService } from './pricing-admin.service';
import {
  BackofficeOrdersController,
  BackofficePricingController,
  PublicPricingController,
  StudentOrdersController,
  TutorPricingController,
} from './pricing.controller';

/**
 * Course prices (tutors), sales and promo codes (team), orders, payments,
 * refunds and tutor earnings.
 */
@Module({
  imports: [ProgressModule],
  controllers: [
    TutorPricingController,
    PublicPricingController,
    StudentOrdersController,
    BackofficePricingController,
    BackofficeOrdersController,
  ],
  providers: [CoursePricingService, EarningsService, OrdersService, PricingAdminService],
  exports: [CoursePricingService],
})
export class PricingModule {}
