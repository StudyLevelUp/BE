import { Module } from '@nestjs/common';
import {
  BackofficeVideoQuestionsController,
  StudentVideoQuestionsController,
  TutorVideoQuestionsController,
} from './video-questions.controller';
import { VideoQuestionsService } from './video-questions.service';

@Module({
  controllers: [
    TutorVideoQuestionsController,
    StudentVideoQuestionsController,
    BackofficeVideoQuestionsController,
  ],
  providers: [VideoQuestionsService],
})
export class VideoQuestionsModule {}
