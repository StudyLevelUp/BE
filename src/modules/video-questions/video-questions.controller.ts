import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentEnrolment } from '../../common/decorators/current-enrolment.decorator';
import {
  AdminRoute,
  StudentEnrolledRoute,
  TutorCourseRoute,
} from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import {
  AnswerVideoQuestionDto,
  LessonVideoQuestionsDto,
  VideoQuestionInputDto,
  VideoQuestionResultDto,
} from './dto/video-question.dto';
import { VideoQuestionsService } from './video-questions.service';

const TUTOR_LESSON = {
  resource: 'lesson' as const,
  param: 'lessonId',
  permissions: [Permission.CurriculumManageOwn],
};

/** Like chapters, these are text edits: allowed on published courses, not while in review. */
@ApiTags('Tutor: questions in a video')
@Controller('tutor/lessons/:lessonId/video-questions')
export class TutorVideoQuestionsController {
  constructor(private readonly questions: VideoQuestionsService) {}

  @Get()
  @TutorCourseRoute(TUTOR_LESSON)
  @ApiOperation({ summary: "Questions inside a lesson's video, in time order, with results" })
  @ApiOkResponse({ type: LessonVideoQuestionsDto })
  list(@Param('lessonId', ParseBigIntIdPipe) lessonId: bigint): Promise<LessonVideoQuestionsDto> {
    return this.questions.list(lessonId);
  }

  @Post()
  @TutorCourseRoute({ ...TUTOR_LESSON, edit: 'text' })
  @ApiOperation({ summary: 'Add a question at a time of the video' })
  @ApiCreatedResponse({ type: LessonVideoQuestionsDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VIDEO_QUESTION_TIME_TAKEN, VIDEO_NOT_READY',
  })
  create(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @Body() dto: VideoQuestionInputDto,
  ): Promise<LessonVideoQuestionsDto> {
    return this.questions.create(lessonId, dto);
  }

  @Post('confirm-times')
  @HttpCode(200)
  @TutorCourseRoute({ ...TUTOR_LESSON, edit: 'text' })
  @ApiOperation({ summary: 'Keep the times after the video was replaced' })
  @ApiOkResponse({ type: LessonVideoQuestionsDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'VIDEO_NOT_READY' })
  confirmTimes(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
  ): Promise<LessonVideoQuestionsDto> {
    return this.questions.confirmTimes(lessonId);
  }

  @Put(':questionId')
  @TutorCourseRoute({ ...TUTOR_LESSON, edit: 'text' })
  @ApiOperation({ summary: 'Save a changed question' })
  @ApiOkResponse({ type: LessonVideoQuestionsDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'VIDEO_QUESTION_TIME_TAKEN, VIDEO_NOT_READY',
  })
  update(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @Param('questionId', ParseBigIntIdPipe) questionId: bigint,
    @Body() dto: VideoQuestionInputDto,
  ): Promise<LessonVideoQuestionsDto> {
    return this.questions.update(lessonId, questionId, dto);
  }

  @Delete(':questionId')
  @TutorCourseRoute({ ...TUTOR_LESSON, edit: 'text' })
  @ApiOperation({ summary: "Delete a question with the students' answers" })
  @ApiOkResponse({ type: LessonVideoQuestionsDto })
  remove(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @Param('questionId', ParseBigIntIdPipe) questionId: bigint,
  ): Promise<LessonVideoQuestionsDto> {
    return this.questions.remove(lessonId, questionId);
  }
}

@ApiTags('Student: course player')
@Controller('student/lessons/:lessonId/video-questions')
export class StudentVideoQuestionsController {
  constructor(private readonly questions: VideoQuestionsService) {}

  @Post(':questionId/answer')
  @HttpCode(200)
  @StudentEnrolledRoute('lesson', 'lessonId', Permission.ProgressUpdateOwn)
  @ApiOperation({
    summary: 'Answer a question inside the video',
    description:
      'Returns the right answer and why. The first answer counts; another one returns the same result.',
  })
  @ApiOkResponse({ type: VideoQuestionResultDto })
  answer(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @Param('questionId', ParseBigIntIdPipe) questionId: bigint,
    @Body() dto: AnswerVideoQuestionDto,
  ): Promise<VideoQuestionResultDto> {
    return this.questions.answer(enrolment, lessonId, questionId, BigInt(dto.optionId));
  }
}

@ApiTags('Back office: courses')
@Controller('backoffice/lessons/:lessonId/video-questions')
export class BackofficeVideoQuestionsController {
  constructor(private readonly questions: VideoQuestionsService) {}

  @Get()
  @AdminRoute(Permission.CourseReview)
  @ApiOperation({ summary: "Questions inside a lesson's video while reviewing a course" })
  @ApiOkResponse({ type: LessonVideoQuestionsDto })
  list(@Param('lessonId', ParseBigIntIdPipe) lessonId: bigint): Promise<LessonVideoQuestionsDto> {
    return this.questions.list(lessonId);
  }
}
