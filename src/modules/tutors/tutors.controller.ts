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
import { TutorRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { SerializationGroup } from '../../common/serialization/serialization';
import { TutorPublicProfileDto } from '../catalogue/dto/public-content.dto';
import { IMAGE_FIELD } from '../media/images/image-upload.service';
import { TutorProfileDto, UpdateTutorProfileDto } from './dto/tutor-profile.dto';
import { TutorsService } from './tutors.service';

@ApiTags('Tutor: profile')
@Controller('tutor/profile')
@SerializeOptions({ groups: [SerializationGroup.Owner] })
export class TutorsController {
  constructor(private readonly tutors: TutorsService) {}

  @Get()
  @TutorRoute(Permission.ProfileReadOwn)
  @ApiOperation({ summary: 'My tutor profile (T-PRO-01)' })
  @ApiOkResponse({ type: TutorProfileDto })
  get(@CurrentUser('id') tutorId: bigint): Promise<TutorProfileDto> {
    return this.tutors.getProfile(tutorId);
  }

  @Patch()
  @TutorRoute(Permission.ProfileUpdateOwn)
  @ApiOperation({ summary: 'Edit my profile, subjects and social links (T-PRO-01..03, T-PRO-05)' })
  @ApiOkResponse({ type: TutorProfileDto })
  update(
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: UpdateTutorProfileDto,
  ): Promise<TutorProfileDto> {
    return this.tutors.updateProfile(tutorId, dto);
  }

  @Get('public-preview')
  @TutorRoute(Permission.ProfileReadOwn)
  @ApiOperation({ summary: 'My public profile as students see it (T-PRO-04)' })
  @ApiOkResponse({ type: TutorPublicProfileDto })
  preview(@CurrentUser('id') tutorId: bigint): Promise<TutorPublicProfileDto> {
    return this.tutors.previewPublicProfile(tutorId);
  }

  @Put('photo')
  @TutorRoute(Permission.ProfileUpdateOwn)
  @UseInterceptors(FileInterceptor(IMAGE_FIELD))
  @ApiOperation({ summary: 'Upload or replace my profile photo (T-PRO-02)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [IMAGE_FIELD],
      properties: { [IMAGE_FIELD]: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: TutorProfileDto })
  @ApiPayloadTooLargeResponse({ type: ErrorResponseDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  setPhoto(
    @CurrentUser('id') tutorId: bigint,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<TutorProfileDto> {
    return this.tutors.setPhoto(tutorId, file);
  }

  @Delete('photo')
  @TutorRoute(Permission.ProfileUpdateOwn)
  @ApiOperation({ summary: 'Remove my profile photo' })
  @ApiOkResponse({ type: TutorProfileDto })
  removePhoto(@CurrentUser('id') tutorId: bigint): Promise<TutorProfileDto> {
    return this.tutors.removePhoto(tutorId);
  }
}
