import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Put,
  SerializeOptions,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StudentRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { SerializationGroup } from '../../common/serialization/serialization';
import { IMAGE_FIELD } from '../media/images/image-upload.service';
import { StudentProfileDto, UpdateStudentProfileDto } from './dto/student-profile.dto';
import { StudentsService } from './students.service';

@ApiTags('Student: profile')
@Controller('student/profile')
@SerializeOptions({ groups: [SerializationGroup.Owner] })
export class StudentsController {
  constructor(private readonly students: StudentsService) {}

  @Get()
  @StudentRoute(Permission.ProfileReadOwn)
  @ApiOperation({ summary: 'My profile (S-PRO-01)' })
  @ApiOkResponse({ type: StudentProfileDto })
  getProfile(@CurrentUser('id') studentId: bigint): Promise<StudentProfileDto> {
    return this.students.getProfile(studentId);
  }

  @Patch()
  @StudentRoute(Permission.ProfileUpdateOwn)
  @ApiOperation({ summary: 'Edit my profile and app language (S-PRO-02, S-PRO-04)' })
  @ApiOkResponse({ type: StudentProfileDto })
  updateProfile(
    @CurrentUser('id') studentId: bigint,
    @Body() dto: UpdateStudentProfileDto,
  ): Promise<StudentProfileDto> {
    return this.students.updateProfile(studentId, dto);
  }

  @Put('photo')
  @StudentRoute(Permission.ProfileUpdateOwn)
  @UseInterceptors(FileInterceptor(IMAGE_FIELD))
  @ApiOperation({ summary: 'Upload or replace my profile photo (S-PRO-03)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [IMAGE_FIELD],
      properties: { [IMAGE_FIELD]: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: StudentProfileDto })
  @ApiPayloadTooLargeResponse({ type: ErrorResponseDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  setPhoto(
    @CurrentUser('id') studentId: bigint,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<StudentProfileDto> {
    return this.students.setPhoto(studentId, file);
  }

  @Delete('photo')
  @StudentRoute(Permission.ProfileUpdateOwn)
  @ApiOperation({ summary: 'Remove my profile photo (S-PRO-03)' })
  @ApiOkResponse({ type: StudentProfileDto })
  removePhoto(@CurrentUser('id') studentId: bigint): Promise<StudentProfileDto> {
    return this.students.removePhoto(studentId);
  }
}
