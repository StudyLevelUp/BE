import { Module } from '@nestjs/common';
import { ImageUploadMulterModule } from '../media/images/image-upload.service';
import { PastPaperQuestionsController } from './past-paper-questions.controller';
import { PastPaperQuestionsService } from './past-paper-questions.service';

@Module({
  imports: [ImageUploadMulterModule],
  controllers: [PastPaperQuestionsController],
  providers: [PastPaperQuestionsService],
})
export class PastPaperQuestionsModule {}
