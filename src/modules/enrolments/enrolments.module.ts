import { Module } from '@nestjs/common';
import { PricingModule } from '../pricing/pricing.module';
import { ProgressModule } from '../progress/progress.module';
import { EnrolmentsController } from './enrolments.controller';
import { EnrolmentsService } from './enrolments.service';

@Module({
  imports: [ProgressModule, PricingModule],
  controllers: [EnrolmentsController],
  providers: [EnrolmentsService],
})
export class EnrolmentsModule {}
