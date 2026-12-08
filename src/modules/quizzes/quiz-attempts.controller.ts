import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Res } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentEnrolment } from '../../common/decorators/current-enrolment.decorator';
import { StudentEnrolledRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import {
  AttemptDto,
  AttemptHistoryItemDto,
  AttemptResultDto,
  AttemptReviewDto,
  QuizOverviewDto,
  SaveAnswerDto,
  SavedAnswerDto,
} from './dto/student-quiz.dto';
import { QuizAttemptsService } from './quiz-attempts.service';

@ApiTags('Student: quizzes')
@Controller('student')
export class QuizAttemptsController {
  constructor(private readonly attempts: QuizAttemptsService) {}

  @Get('quizzes/:quizId')
  @StudentEnrolledRoute('quiz', 'quizId', Permission.QuizAttempt)
  @ApiOperation({ summary: 'Quiz start screen with my results (S-QZ-01, S-QZ-11)' })
  @ApiOkResponse({ type: QuizOverviewDto })
  overview(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Param('quizId', ParseBigIntIdPipe) quizId: bigint,
  ): Promise<QuizOverviewDto> {
    return this.attempts.overview(enrolment, quizId);
  }

  @Post('quizzes/:quizId/attempts')
  @StudentEnrolledRoute('quiz', 'quizId', Permission.QuizAttempt)
  @ApiOperation({
    summary: 'Start an attempt, or resume the open one (S-QZ-02)',
    description:
      '201 with a new attempt, 200 with the open one. An open attempt whose time ran out is submitted first. No attempt limit (S-QZ-12).',
  })
  @ApiCreatedResponse({ type: AttemptDto })
  @ApiOkResponse({ type: AttemptDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'QUIZ_EMPTY' })
  async start(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Param('quizId', ParseBigIntIdPipe) quizId: bigint,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AttemptDto> {
    const { attempt, created } = await this.attempts.start(enrolment, quizId);
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return attempt;
  }

  @Get('quizzes/:quizId/attempts')
  @StudentEnrolledRoute('quiz', 'quizId', Permission.QuizAttempt)
  @ApiOperation({ summary: 'My attempts at this quiz, newest first (S-QZ-11)' })
  @ApiOkResponse({ type: [AttemptHistoryItemDto] })
  history(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Param('quizId', ParseBigIntIdPipe) quizId: bigint,
  ): Promise<AttemptHistoryItemDto[]> {
    return this.attempts.history(enrolment, quizId);
  }

  @Get('attempts/:attemptId')
  @StudentEnrolledRoute('attempt', 'attemptId', Permission.QuizAttempt)
  @ApiOperation({
    summary: 'Resume an open attempt (S-QZ-03, S-QZ-13)',
    description: 'Questions in my order with saved answers; never the correct answers.',
  })
  @ApiOkResponse({ type: AttemptDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'QUIZ_ATTEMPT_ALREADY_SUBMITTED' })
  get(@Param('attemptId', ParseBigIntIdPipe) attemptId: bigint): Promise<AttemptDto> {
    return this.attempts.getAttempt(attemptId);
  }

  @Put('attempts/:attemptId/answers/:questionId')
  @StudentEnrolledRoute('attempt', 'attemptId', Permission.QuizAttempt)
  @ApiOperation({ summary: 'Autosave an answer; null clears it (S-QZ-03)' })
  @ApiOkResponse({ type: SavedAnswerDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'QUIZ_ATTEMPT_ALREADY_SUBMITTED, QUIZ_ATTEMPT_EXPIRED',
  })
  saveAnswer(
    @Param('attemptId', ParseBigIntIdPipe) attemptId: bigint,
    @Param('questionId', ParseBigIntIdPipe) questionId: bigint,
    @Body() dto: SaveAnswerDto,
  ): Promise<SavedAnswerDto> {
    return this.attempts.saveAnswer(attemptId, questionId, dto);
  }

  @Post('attempts/:attemptId/submit')
  @StudentEnrolledRoute('attempt', 'attemptId', Permission.QuizAttempt)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Submit and score (S-QZ-04..08)',
    description: 'Idempotent: submitting again returns the same result.',
  })
  @ApiOkResponse({ type: AttemptResultDto })
  submit(@Param('attemptId', ParseBigIntIdPipe) attemptId: bigint): Promise<AttemptResultDto> {
    return this.attempts.submit(attemptId);
  }

  @Get('attempts/:attemptId/review')
  @StudentEnrolledRoute('attempt', 'attemptId', Permission.QuizAttempt)
  @ApiOperation({ summary: 'Correct answers and explanations after submission (S-QZ-10)' })
  @ApiOkResponse({ type: AttemptReviewDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'QUIZ_ATTEMPT_NOT_SUBMITTED' })
  review(@Param('attemptId', ParseBigIntIdPipe) attemptId: bigint): Promise<AttemptReviewDto> {
    return this.attempts.review(attemptId);
  }
}
