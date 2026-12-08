import { Module } from '@nestjs/common';
import { DocumentUploadMulterModule } from '../media/documents/document-upload.service';
import { QualificationsController } from './qualifications.controller';
import { QualificationsService } from './qualifications.service';

@Module({
  imports: [DocumentUploadMulterModule],
  controllers: [QualificationsController],
  providers: [QualificationsService],
  exports: [QualificationsService],
})
export class QualificationsModule {}
