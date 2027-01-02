import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { CommonModule } from './common/common.module';
import { buildLoggerParams } from './common/logging/logger.config';
import { buildThrottlerOptions } from './common/throttling/throttling';
import { AppConfigModule, type AppConfigService } from './config/config.module';
import { AuthModule } from './modules/auth/auth.module';
import { BackofficeModule } from './modules/backoffice/backoffice.module';
import { CatalogueModule } from './modules/catalogue/catalogue.module';
import { ChaptersModule } from './modules/chapters/chapters.module';
import { VideoQuestionsModule } from './modules/video-questions/video-questions.module';
import { CoursesModule } from './modules/courses/courses.module';
import { CurriculumModule } from './modules/curriculum/curriculum.module';
import { EnrolmentsModule } from './modules/enrolments/enrolments.module';
import { HealthModule } from './modules/health/health.module';
import { InsightsModule } from './modules/insights/insights.module';
import { MediaModule } from './modules/media/media.module';
import { StorageModule } from './modules/media/storage/storage.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { PastPaperQuestionsModule } from './modules/past-paper-questions/past-paper-questions.module';
import { ProgressModule } from './modules/progress/progress.module';
import { QualificationsModule } from './modules/qualifications/qualifications.module';
import { QuizzesModule } from './modules/quizzes/quizzes.module';
import { ReportsModule } from './modules/reports/reports.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { StudentsModule } from './modules/students/students.module';
import { SubjectsModule } from './modules/subjects/subjects.module';
import { TutorsModule } from './modules/tutors/tutors.module';
import { UsersModule } from './modules/users/users.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    AppConfigModule,
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: AppConfigService) =>
        buildLoggerParams(config.get('app', { infer: true })),
    }),
    PrismaModule,
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: AppConfigService) =>
        buildThrottlerOptions(config.get('throttle', { infer: true })),
    }),
    ScheduleModule.forRoot(),
    CommonModule,
    StorageModule,
    MediaModule,
    UsersModule,
    AuthModule,
    SubjectsModule,
    CatalogueModule,
    StudentsModule,
    EnrolmentsModule,
    ProgressModule,
    QuizzesModule,
    ReviewsModule,
    ReportsModule,
    TutorsModule,
    QualificationsModule,
    CoursesModule,
    CurriculumModule,
    ChaptersModule,
    VideoQuestionsModule,
    PastPaperQuestionsModule,
    InsightsModule,
    PricingModule,
    BackofficeModule,
    HealthModule,
  ],
})
export class AppModule {}
