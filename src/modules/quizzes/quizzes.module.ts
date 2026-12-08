import { Module } from '@nestjs/common';
import { ImageUploadMulterModule } from '../media/images/image-upload.service';
import { ProgressModule } from '../progress/progress.module';
import { QuizAttemptsController } from './quiz-attempts.controller';
import { QuizAttemptsService } from './quiz-attempts.service';
import { QuizBuilderController } from './quiz-builder.controller';
import { QuizBuilderService } from './quiz-builder.service';
import { QuizImportService } from './quiz-import.service';

@Module({
  imports: [ProgressModule, ImageUploadMulterModule],
  controllers: [QuizBuilderController, QuizAttemptsController],
  providers: [QuizBuilderService, QuizImportService, QuizAttemptsService],
})
export class QuizzesModule {}
