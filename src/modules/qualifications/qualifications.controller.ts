import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TutorCourseRoute, TutorRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ReorderDto } from '../../common/dto/reorder.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { DOCUMENT_FIELD } from '../media/documents/document-upload.service';
import {
  CreateQualificationDto,
  QualificationDto,
  SaveAchievementDto,
  TutorAchievementDto,
  UpdateAchievementDto,
  UpdateQualificationDto,
} from './dto/qualification.dto';
import { QualificationsService } from './qualifications.service';

const manage = [Permission.QualificationManageOwn];
const ownQualification = () =>
  TutorCourseRoute({ resource: 'qualification', param: 'qualificationId', permissions: manage });
const ownAchievement = () =>
  TutorCourseRoute({ resource: 'achievement', param: 'achievementId', permissions: manage });

@ApiTags('Tutor: qualifications & achievements')
@Controller('tutor')
export class QualificationsController {
  constructor(private readonly qualifications: QualificationsService) {}

  @Get('qualifications')
  @TutorRoute(...manage)
  @ApiOperation({ summary: 'My qualifications in display order (T-QUA-01)' })
  @ApiOkResponse({ type: [QualificationDto] })
  list(@CurrentUser('id') tutorId: bigint): Promise<QualificationDto[]> {
    return this.qualifications.list(tutorId);
  }

  @Post('qualifications')
  @TutorRoute(...manage)
  @ApiOperation({ summary: 'Add a qualification (T-QUA-02, T-QUA-08)' })
  @ApiCreatedResponse({ type: QualificationDto })
  create(
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: CreateQualificationDto,
  ): Promise<QualificationDto> {
    return this.qualifications.create(tutorId, dto);
  }

  @Put('qualifications/order')
  @TutorRoute(...manage)
  @ApiOperation({ summary: 'Reorder: send every qualification id in the new order (T-QUA-05)' })
  @ApiOkResponse({ type: [QualificationDto] })
  reorder(
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: ReorderDto,
  ): Promise<QualificationDto[]> {
    return this.qualifications.reorder(tutorId, dto);
  }

  @Patch('qualifications/:qualificationId')
  @ownQualification()
  @ApiOperation({
    summary: 'Edit a qualification (T-QUA-03, T-QUA-08)',
    description: 'Changing the facts of a verified qualification sends it back for verification.',
  })
  @ApiOkResponse({ type: QualificationDto })
  update(
    @Param('qualificationId', ParseBigIntIdPipe) qualificationId: bigint,
    @Body() dto: UpdateQualificationDto,
  ): Promise<QualificationDto> {
    return this.qualifications.update(qualificationId, dto);
  }

  @Delete('qualifications/:qualificationId')
  @ownQualification()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a qualification and its documents (T-QUA-04)' })
  @ApiNoContentResponse()
  remove(
    @CurrentUser('id') tutorId: bigint,
    @Param('qualificationId', ParseBigIntIdPipe) qualificationId: bigint,
  ): Promise<void> {
    return this.qualifications.remove(tutorId, qualificationId);
  }

  @Post('qualifications/:qualificationId/documents')
  @ownQualification()
  @UseInterceptors(FileInterceptor(DOCUMENT_FIELD))
  @ApiOperation({
    summary: 'Upload a private supporting document (T-QUA-06)',
    description: 'PDF or a photo of the certificate. Only you and the team can open it.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [DOCUMENT_FIELD],
      properties: { [DOCUMENT_FIELD]: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ type: QualificationDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  addDocument(
    @CurrentUser('id') tutorId: bigint,
    @Param('qualificationId', ParseBigIntIdPipe) qualificationId: bigint,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<QualificationDto> {
    return this.qualifications.addDocument(tutorId, qualificationId, file);
  }

  @Delete('qualifications/:qualificationId/documents/:documentId')
  @ownQualification()
  @ApiOperation({ summary: 'Remove a supporting document' })
  @ApiOkResponse({ type: QualificationDto })
  removeDocument(
    @Param('qualificationId', ParseBigIntIdPipe) qualificationId: bigint,
    @Param('documentId', ParseBigIntIdPipe) documentId: bigint,
  ): Promise<QualificationDto> {
    return this.qualifications.removeDocument(qualificationId, documentId);
  }

  @Get('achievements')
  @TutorRoute(...manage)
  @ApiOperation({ summary: 'My achievements (T-QUA-09)' })
  @ApiOkResponse({ type: [TutorAchievementDto] })
  listAchievements(@CurrentUser('id') tutorId: bigint): Promise<TutorAchievementDto[]> {
    return this.qualifications.listAchievements(tutorId);
  }

  @Post('achievements')
  @TutorRoute(...manage)
  @ApiOperation({ summary: 'Add an achievement (T-QUA-09)' })
  @ApiCreatedResponse({ type: TutorAchievementDto })
  createAchievement(
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: SaveAchievementDto,
  ): Promise<TutorAchievementDto> {
    return this.qualifications.createAchievement(tutorId, dto);
  }

  @Put('achievements/order')
  @TutorRoute(...manage)
  @ApiOperation({ summary: 'Reorder achievements' })
  @ApiOkResponse({ type: [TutorAchievementDto] })
  reorderAchievements(
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: ReorderDto,
  ): Promise<TutorAchievementDto[]> {
    return this.qualifications.reorderAchievements(tutorId, dto);
  }

  @Patch('achievements/:achievementId')
  @ownAchievement()
  @ApiOperation({ summary: 'Edit an achievement' })
  @ApiOkResponse({ type: TutorAchievementDto })
  updateAchievement(
    @Param('achievementId', ParseBigIntIdPipe) achievementId: bigint,
    @Body() dto: UpdateAchievementDto,
  ): Promise<TutorAchievementDto> {
    return this.qualifications.updateAchievement(achievementId, dto);
  }

  @Delete('achievements/:achievementId')
  @ownAchievement()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an achievement' })
  @ApiNoContentResponse()
  removeAchievement(
    @CurrentUser('id') tutorId: bigint,
    @Param('achievementId', ParseBigIntIdPipe) achievementId: bigint,
  ): Promise<void> {
    return this.qualifications.removeAchievement(tutorId, achievementId);
  }
}
