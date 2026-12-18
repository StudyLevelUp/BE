import { Module } from '@nestjs/common';
import { DocumentUploadMulterModule } from '../media/documents/document-upload.service';
import { PricingModule } from '../pricing/pricing.module';
import { CourseDuplicationService } from './course-duplication.service';
import { CoursePublishingService } from './course-publishing.service';
import { CoursesController } from './courses.controller';
import { CoursesService } from './courses.service';

@Module({
  // Thumbnails and PDFs: Multer takes the larger document limit; the image
  // service still enforces UPLOAD_MAX_IMAGE_MB.
  imports: [DocumentUploadMulterModule, PricingModule],
  controllers: [CoursesController],
  providers: [CoursesService, CoursePublishingService, CourseDuplicationService],
  exports: [CoursesService, CoursePublishingService],
})
export class CoursesModule {}
