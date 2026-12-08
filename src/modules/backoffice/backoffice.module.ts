import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CoursesModule } from '../courses/courses.module';
import { CurriculumModule } from '../curriculum/curriculum.module';
import { QualificationsModule } from '../qualifications/qualifications.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { TutorsModule } from '../tutors/tutors.module';
import { BackofficeCoursesService } from './backoffice-courses.service';
import { BackofficeModerationService } from './backoffice-moderation.service';
import { BackofficeTutorsService } from './backoffice-tutors.service';
import {
  BackofficeCoursesController,
  BackofficeModerationController,
  BackofficeTutorsController,
} from './backoffice.controller';

@Module({
  imports: [
    AuthModule,
    TutorsModule,
    QualificationsModule,
    CoursesModule,
    CurriculumModule,
    ReviewsModule,
  ],
  controllers: [
    BackofficeTutorsController,
    BackofficeCoursesController,
    BackofficeModerationController,
  ],
  providers: [BackofficeTutorsService, BackofficeCoursesService, BackofficeModerationService],
})
export class BackofficeModule {}
