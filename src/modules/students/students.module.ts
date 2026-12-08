import { Module } from '@nestjs/common';
import { ImageUploadMulterModule } from '../media/images/image-upload.service';
import { StudentsController } from './students.controller';
import { StudentsService } from './students.service';

@Module({
  imports: [ImageUploadMulterModule],
  controllers: [StudentsController],
  providers: [StudentsService],
})
export class StudentsModule {}
