import { Module } from '@nestjs/common';
import { CourseFeedbackService } from './course-feedback.service';
import { InsightsController } from './insights.controller';
import { InsightsService } from './insights.service';

@Module({
  controllers: [InsightsController],
  providers: [InsightsService, CourseFeedbackService],
})
export class InsightsModule {}
