import { Module } from '@nestjs/common';
import { RatingStatsService } from './rating-stats.service';
import { ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';

@Module({
  controllers: [ReviewsController],
  providers: [ReviewsService, RatingStatsService],
  exports: [RatingStatsService],
})
export class ReviewsModule {}
