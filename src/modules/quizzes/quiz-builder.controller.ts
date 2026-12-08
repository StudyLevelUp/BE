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
  ApiBadRequestResponse,
  ApiBody,
  type ApiBodyOptions,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { OwnedResourceContext } from '../../common/authorization/auth-user';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OwnedResource, ownedCourseId } from '../../common/decorators/owned-resource.decorator';
import { TutorCourseRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ReorderDto } from '../../common/dto/reorder.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { IMAGE_FIELD } from '../media/images/image-upload.service';
import { QuizPreviewDto } from './dto/student-quiz.dto';
import {
  CreateQuizDto,
  QuizImportResultDto,
  QuizQuestionInputDto,
  TutorQuizDto,
  TutorQuizQuestionDto,
  TutorQuizSummaryDto,
  UpdateQuizDto,
  UpdateQuizQuestionDto,
} from './dto/tutor-quiz.dto';
import { QuizBuilderService } from './quiz-builder.service';
import {
  QUIZ_CSV_COLUMNS,
  QUIZ_CSV_FIELD,
  QUIZ_CSV_MAX_BYTES,
  QUIZ_CSV_MAX_ROWS,
  QuizImportService,
} from './quiz-import.service';

const manage = [Permission.QuizManageOwn];
const imageBody: ApiBodyOptions = {
  schema: {
    type: 'object',
    required: [IMAGE_FIELD],
    properties: { [IMAGE_FIELD]: { type: 'string', format: 'binary' } },
  },
};

@ApiTags('Tutor: quiz builder')
@Controller('tutor')
export class QuizBuilderController {
  constructor(
    private readonly builder: QuizBuilderService,
    private readonly importer: QuizImportService,
  ) {}

  @Get('courses/:courseId/quizzes')
  @TutorCourseRoute({ permissions: manage })
  @ApiOperation({ summary: 'All quizzes of a course, including practice quizzes on lessons' })
  @ApiOkResponse({ type: [TutorQuizSummaryDto] })
  list(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<TutorQuizSummaryDto[]> {
    return this.builder.listForCourse(courseId);
  }

  @Post('courses/:courseId/quizzes')
  @TutorCourseRoute({ permissions: manage, edit: 'structure' })
  @ApiOperation({ summary: 'Create a course quiz (T-QZ-01, T-QZ-02)' })
  @ApiCreatedResponse({ type: TutorQuizDto })
  createForCourse(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Body() dto: CreateQuizDto,
  ): Promise<TutorQuizDto> {
    return this.builder.createForCourse(courseId, dto);
  }

  @Post('lessons/:lessonId/quizzes')
  @TutorCourseRoute({
    resource: 'lesson',
    param: 'lessonId',
    permissions: manage,
    edit: 'structure',
  })
  @ApiOperation({ summary: 'Create a practice quiz on a lesson (T-QZ-10); never required' })
  @ApiCreatedResponse({ type: TutorQuizDto })
  createForLesson(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @Body() dto: CreateQuizDto,
  ): Promise<TutorQuizDto> {
    return this.builder.createForLesson(lessonId, dto);
  }

  @Get('quizzes/:quizId')
  @TutorCourseRoute({ resource: 'quiz', param: 'quizId', permissions: manage })
  @ApiOperation({ summary: 'A quiz with its questions and correct answers' })
  @ApiOkResponse({ type: TutorQuizDto })
  get(@Param('quizId', ParseBigIntIdPipe) quizId: bigint): Promise<TutorQuizDto> {
    return this.builder.getQuiz(quizId);
  }

  @Patch('quizzes/:quizId')
  @TutorCourseRoute({ resource: 'quiz', param: 'quizId', permissions: manage, edit: 'text' })
  @ApiOperation({
    summary: 'Edit quiz settings (T-QZ-02, T-QZ-09)',
    description:
      'Title and instructions are text edits. Pass mark, required flag, shuffle and time limit are structural edits (blocked while the course is in review).',
  })
  @ApiOkResponse({ type: TutorQuizDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  update(
    @Param('quizId', ParseBigIntIdPipe) quizId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
    @Body() dto: UpdateQuizDto,
  ): Promise<TutorQuizDto> {
    return this.builder.updateQuiz(quizId, ownedCourseId(owned), dto);
  }

  @Delete('quizzes/:quizId')
  @TutorCourseRoute({ resource: 'quiz', param: 'quizId', permissions: manage, edit: 'structure' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a quiz nobody has attempted (else 409 QUIZ_HAS_ATTEMPTS)' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorResponseDto })
  remove(@Param('quizId', ParseBigIntIdPipe) quizId: bigint): Promise<void> {
    return this.builder.deleteQuiz(quizId);
  }

  @Post('quizzes/:quizId/publish')
  @TutorCourseRoute({ resource: 'quiz', param: 'quizId', permissions: manage, edit: 'structure' })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Publish a quiz (T-QZ-07)',
    description: 'Problems are listed in `details` with 409 QUIZ_NOT_PUBLISHABLE.',
  })
  @ApiOkResponse({ type: TutorQuizDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  publish(@Param('quizId', ParseBigIntIdPipe) quizId: bigint): Promise<TutorQuizDto> {
    return this.builder.publish(quizId);
  }

  @Post('quizzes/:quizId/unpublish')
  @TutorCourseRoute({ resource: 'quiz', param: 'quizId', permissions: manage, edit: 'structure' })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Back to draft: hidden from students' })
  @ApiOkResponse({ type: TutorQuizDto })
  unpublish(@Param('quizId', ParseBigIntIdPipe) quizId: bigint): Promise<TutorQuizDto> {
    return this.builder.unpublish(quizId);
  }

  @Get('quizzes/:quizId/preview')
  @TutorCourseRoute({ resource: 'quiz', param: 'quizId', permissions: manage })
  @ApiOperation({ summary: 'Preview as a student, without answers (T-QZ-06)' })
  @ApiOkResponse({ type: QuizPreviewDto })
  preview(@Param('quizId', ParseBigIntIdPipe) quizId: bigint): Promise<QuizPreviewDto> {
    return this.builder.preview(quizId);
  }

  @Post('quizzes/:quizId/questions')
  @TutorCourseRoute({ resource: 'quiz', param: 'quizId', permissions: manage, edit: 'structure' })
  @ApiOperation({ summary: 'Add an MCQ: 2-5 options, exactly one correct (T-QZ-03, T-QZ-08)' })
  @ApiCreatedResponse({ type: TutorQuizQuestionDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  addQuestion(
    @Param('quizId', ParseBigIntIdPipe) quizId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
    @Body() dto: QuizQuestionInputDto,
  ): Promise<TutorQuizQuestionDto> {
    return this.builder.addQuestion(quizId, ownedCourseId(owned), dto);
  }

  @Put('quizzes/:quizId/questions/order')
  @TutorCourseRoute({ resource: 'quiz', param: 'quizId', permissions: manage, edit: 'structure' })
  @ApiOperation({ summary: 'Reorder questions: send every question id in the new order' })
  @ApiOkResponse({ type: TutorQuizDto })
  reorder(
    @Param('quizId', ParseBigIntIdPipe) quizId: bigint,
    @Body() dto: ReorderDto,
  ): Promise<TutorQuizDto> {
    return this.builder.reorderQuestions(quizId, dto);
  }

  @Post('quizzes/:quizId/questions/import')
  @TutorCourseRoute({ resource: 'quiz', param: 'quizId', permissions: manage, edit: 'structure' })
  @UseInterceptors(
    FileInterceptor(QUIZ_CSV_FIELD, {
      defParamCharset: 'utf8',
      limits: { fileSize: QUIZ_CSV_MAX_BYTES, files: 1, fields: 5 },
    }),
  )
  @ApiOperation({
    summary: 'Import questions from CSV (T-QZ-05)',
    description: `UTF-8 CSV with header \`${QUIZ_CSV_COLUMNS.join(',')}\`; \`correct\` is 1-5 or A-E. At most ${QUIZ_CSV_MAX_ROWS} rows and 1 MB. All or nothing: on any problem nothing is imported and \`details\` lists \`{ row, column?, message }\`.`,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [QUIZ_CSV_FIELD],
      properties: { [QUIZ_CSV_FIELD]: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ type: QuizImportResultDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  importCsv(
    @Param('quizId', ParseBigIntIdPipe) quizId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<QuizImportResultDto> {
    return this.importer.importCsv(quizId, ownedCourseId(owned), file);
  }

  @Patch('quiz-questions/:questionId')
  @TutorCourseRoute({
    resource: 'quizQuestion',
    param: 'questionId',
    permissions: manage,
    edit: 'text',
  })
  @ApiOperation({
    summary: 'Edit a question (T-QZ-03, T-QZ-08)',
    description:
      '`options`, when sent, is the complete list. Once students have answered the question, only option texts can change (same ids, order and correct answer); otherwise 409 QUIZ_QUESTION_LOCKED.',
  })
  @ApiOkResponse({ type: TutorQuizQuestionDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  updateQuestion(
    @Param('questionId', ParseBigIntIdPipe) questionId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
    @Body() dto: UpdateQuizQuestionDto,
  ): Promise<TutorQuizQuestionDto> {
    return this.builder.updateQuestion(questionId, ownedCourseId(owned), dto);
  }

  @Delete('quiz-questions/:questionId')
  @TutorCourseRoute({
    resource: 'quizQuestion',
    param: 'questionId',
    permissions: manage,
    edit: 'structure',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a question (archived if students answered it)' })
  @ApiNoContentResponse()
  removeQuestion(@Param('questionId', ParseBigIntIdPipe) questionId: bigint): Promise<void> {
    return this.builder.deleteQuestion(questionId);
  }

  @Put('quiz-questions/:questionId/image')
  @TutorCourseRoute({
    resource: 'quizQuestion',
    param: 'questionId',
    permissions: manage,
    edit: 'text',
  })
  @UseInterceptors(FileInterceptor(IMAGE_FIELD))
  @ApiOperation({ summary: 'Upload or replace the question image (T-QZ-04)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody(imageBody)
  @ApiOkResponse({ type: TutorQuizQuestionDto })
  setImage(
    @Param('questionId', ParseBigIntIdPipe) questionId: bigint,
    @CurrentUser('id') tutorId: bigint,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<TutorQuizQuestionDto> {
    return this.builder.setQuestionImage(questionId, tutorId, file);
  }

  @Delete('quiz-questions/:questionId/image')
  @TutorCourseRoute({
    resource: 'quizQuestion',
    param: 'questionId',
    permissions: manage,
    edit: 'text',
  })
  @ApiOperation({ summary: 'Remove the question image' })
  @ApiOkResponse({ type: TutorQuizQuestionDto })
  removeImage(
    @Param('questionId', ParseBigIntIdPipe) questionId: bigint,
  ): Promise<TutorQuizQuestionDto> {
    return this.builder.removeQuestionImage(questionId);
  }
}
