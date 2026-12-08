import { Module } from '@nestjs/common';
import { DocumentUploadMulterModule } from '../media/documents/document-upload.service';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';
import { CurriculumController } from './curriculum.controller';
import { CurriculumService } from './curriculum.service';

@Module({
  imports: [DocumentUploadMulterModule],
  controllers: [CurriculumController, AttachmentsController],
  providers: [CurriculumService, AttachmentsService],
  exports: [CurriculumService],
})
export class CurriculumModule {}
