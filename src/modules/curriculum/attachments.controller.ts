import {
  Body,
  Controller,
  Delete,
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
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TutorCourseRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ReorderDto } from '../../common/dto/reorder.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { AttachmentKind } from '../../generated/prisma/enums';
import { DOCUMENT_FIELD } from '../media/documents/document-upload.service';
import { AttachmentsService } from './attachments.service';
import { CreateAttachmentDto, TutorLessonDto, UpdateAttachmentDto } from './dto/curriculum.dto';

const PERMS = [Permission.CurriculumManageOwn];

/** Lesson PDFs (T-VID-07). Adding, renaming and replacing are text edits; deleting and reordering are structural. */
@ApiTags('Tutor: curriculum')
@Controller('tutor')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Post('lessons/:lessonId/attachments')
  @TutorCourseRoute({ resource: 'lesson', param: 'lessonId', permissions: PERMS, edit: 'text' })
  @UseInterceptors(FileInterceptor(DOCUMENT_FIELD))
  @ApiOperation({ summary: 'Attach a PDF to a lesson (T-VID-07)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [DOCUMENT_FIELD],
      properties: {
        [DOCUMENT_FIELD]: { type: 'string', format: 'binary' },
        displayName: { type: 'string', maxLength: 200 },
        kind: { type: 'string', enum: Object.values(AttachmentKind) },
      },
    },
  })
  @ApiCreatedResponse({ type: TutorLessonDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  add(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: CreateAttachmentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<TutorLessonDto> {
    return this.attachments.add(lessonId, tutorId, dto, file);
  }

  @Put('lessons/:lessonId/attachments/order')
  @TutorCourseRoute({
    resource: 'lesson',
    param: 'lessonId',
    permissions: PERMS,
    edit: 'structure',
  })
  @ApiOperation({ summary: 'Reorder the attachments of a lesson' })
  @ApiOkResponse({ type: TutorLessonDto })
  reorder(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @Body() dto: ReorderDto,
  ): Promise<TutorLessonDto> {
    return this.attachments.reorder(lessonId, dto);
  }

  @Patch('attachments/:attachmentId')
  @TutorCourseRoute({
    resource: 'attachment',
    param: 'attachmentId',
    permissions: PERMS,
    edit: 'text',
  })
  @ApiOperation({ summary: 'Rename an attachment or change its kind' })
  @ApiOkResponse({ type: TutorLessonDto })
  update(
    @Param('attachmentId', ParseBigIntIdPipe) attachmentId: bigint,
    @Body() dto: UpdateAttachmentDto,
  ): Promise<TutorLessonDto> {
    return this.attachments.update(attachmentId, dto);
  }

  @Put('attachments/:attachmentId/file')
  @TutorCourseRoute({
    resource: 'attachment',
    param: 'attachmentId',
    permissions: PERMS,
    edit: 'text',
  })
  @UseInterceptors(FileInterceptor(DOCUMENT_FIELD))
  @ApiOperation({ summary: 'Replace the PDF, keeping name, kind and position' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [DOCUMENT_FIELD],
      properties: { [DOCUMENT_FIELD]: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: TutorLessonDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  replaceFile(
    @Param('attachmentId', ParseBigIntIdPipe) attachmentId: bigint,
    @CurrentUser('id') tutorId: bigint,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<TutorLessonDto> {
    return this.attachments.replaceFile(attachmentId, tutorId, file);
  }

  @Delete('attachments/:attachmentId')
  @TutorCourseRoute({
    resource: 'attachment',
    param: 'attachmentId',
    permissions: PERMS,
    edit: 'structure',
  })
  @ApiOperation({ summary: 'Delete an attachment' })
  @ApiOkResponse({ type: TutorLessonDto })
  remove(@Param('attachmentId', ParseBigIntIdPipe) attachmentId: bigint): Promise<TutorLessonDto> {
    return this.attachments.remove(attachmentId);
  }
}
