import {
  Body,
  Controller,
  Delete,
  Get,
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
  ApiConflictResponse,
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
import { IMAGE_FIELD } from '../media/images/image-upload.service';
import {
  CreatePastPaperQuestionDto,
  LessonPastPaperQuestionsDto,
  UpdatePastPaperQuestionDto,
} from './dto/past-paper-question.dto';
import { PastPaperQuestionsService } from './past-paper-questions.service';

const PERMS = [Permission.CurriculumManageOwn];

/**
 * Past-paper questions (T-PPQ-01..04). Adding and editing are text edits
 * (allowed on published courses); deleting and reordering are structural.
 * The display mode is set on the course and the lesson.
 */
@ApiTags('Tutor: past-paper questions')
@Controller('tutor')
export class PastPaperQuestionsController {
  constructor(private readonly questions: PastPaperQuestionsService) {}

  @Get('lessons/:lessonId/past-paper-questions')
  @TutorCourseRoute({ resource: 'lesson', param: 'lessonId', permissions: PERMS })
  @ApiOperation({ summary: 'Past-paper questions of a lesson, in order' })
  @ApiOkResponse({ type: LessonPastPaperQuestionsDto })
  list(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
  ): Promise<LessonPastPaperQuestionsDto> {
    return this.questions.list(lessonId);
  }

  @Post('lessons/:lessonId/past-paper-questions')
  @TutorCourseRoute({ resource: 'lesson', param: 'lessonId', permissions: PERMS, edit: 'text' })
  @UseInterceptors(FileInterceptor(IMAGE_FIELD))
  @ApiOperation({
    summary: 'Add a past-paper question (T-PPQ-02, T-PPQ-03)',
    description:
      'JSON, or multipart/form-data with an optional `file` image. Text, an image or both. 409 PAST_PAPER_QUESTION_EXISTS for the same year and number; 409 CHAPTER_ALREADY_LINKED.',
  })
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['paperYear', 'questionNumber'],
      properties: {
        paperYear: { type: 'integer', example: 2019 },
        questionNumber: { type: 'integer', example: 4 },
        questionText: { type: 'string' },
        syllabusSubunitId: { type: 'integer' },
        chapterId: { type: 'string', example: '31' },
        [IMAGE_FIELD]: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiCreatedResponse({ type: LessonPastPaperQuestionsDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  create(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: CreatePastPaperQuestionDto,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<LessonPastPaperQuestionsDto> {
    return this.questions.create(lessonId, tutorId, dto, file);
  }

  @Put('lessons/:lessonId/past-paper-questions/order')
  @TutorCourseRoute({
    resource: 'lesson',
    param: 'lessonId',
    permissions: PERMS,
    edit: 'structure',
  })
  @ApiOperation({ summary: 'Reorder the questions of a lesson (T-PPQ-04)' })
  @ApiOkResponse({ type: LessonPastPaperQuestionsDto })
  reorder(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @Body() dto: ReorderDto,
  ): Promise<LessonPastPaperQuestionsDto> {
    return this.questions.reorder(lessonId, dto);
  }

  @Patch('past-paper-questions/:ppqId')
  @TutorCourseRoute({
    resource: 'pastPaperQuestion',
    param: 'ppqId',
    permissions: PERMS,
    edit: 'text',
  })
  @ApiOperation({ summary: 'Edit a question; null clears text, tag or chapter link' })
  @ApiOkResponse({ type: LessonPastPaperQuestionsDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  update(
    @Param('ppqId', ParseBigIntIdPipe) ppqId: bigint,
    @Body() dto: UpdatePastPaperQuestionDto,
  ): Promise<LessonPastPaperQuestionsDto> {
    return this.questions.update(ppqId, dto);
  }

  @Delete('past-paper-questions/:ppqId')
  @TutorCourseRoute({
    resource: 'pastPaperQuestion',
    param: 'ppqId',
    permissions: PERMS,
    edit: 'structure',
  })
  @ApiOperation({ summary: 'Delete a question' })
  @ApiOkResponse({ type: LessonPastPaperQuestionsDto })
  remove(@Param('ppqId', ParseBigIntIdPipe) ppqId: bigint): Promise<LessonPastPaperQuestionsDto> {
    return this.questions.remove(ppqId);
  }

  @Put('past-paper-questions/:ppqId/image')
  @TutorCourseRoute({
    resource: 'pastPaperQuestion',
    param: 'ppqId',
    permissions: PERMS,
    edit: 'text',
  })
  @UseInterceptors(FileInterceptor(IMAGE_FIELD))
  @ApiOperation({ summary: 'Upload or replace the question image' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [IMAGE_FIELD],
      properties: { [IMAGE_FIELD]: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOkResponse({ type: LessonPastPaperQuestionsDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  setImage(
    @Param('ppqId', ParseBigIntIdPipe) ppqId: bigint,
    @CurrentUser('id') tutorId: bigint,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<LessonPastPaperQuestionsDto> {
    return this.questions.setImage(ppqId, tutorId, file);
  }

  @Delete('past-paper-questions/:ppqId/image')
  @TutorCourseRoute({
    resource: 'pastPaperQuestion',
    param: 'ppqId',
    permissions: PERMS,
    edit: 'text',
  })
  @ApiOperation({ summary: 'Remove the image (the question must have text)' })
  @ApiOkResponse({ type: LessonPastPaperQuestionsDto })
  removeImage(
    @Param('ppqId', ParseBigIntIdPipe) ppqId: bigint,
  ): Promise<LessonPastPaperQuestionsDto> {
    return this.questions.removeImage(ppqId);
  }
}
