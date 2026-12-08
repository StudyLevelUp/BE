import { Body, Controller, Delete, Get, Param, Put, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TutorCourseRoute, TutorRoute } from '../../common/decorators/route.decorators';
import { ApiPageResponse, type PageDto } from '../../common/dto/pagination.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { CourseFeedbackService } from './course-feedback.service';
import {
  CourseInsightsDto,
  CourseInsightsSummaryDto,
  CourseReportDto,
  HardQuestionDto,
  HardestQuestionsQueryDto,
  LessonInsightsListDto,
  ReportListQueryDto,
  SaveReviewReplyDto,
  TutorReviewDto,
  TutorReviewQueryDto,
} from './dto/insights.dto';
import { InsightsService } from './insights.service';

const insights = () => TutorCourseRoute({ permissions: [Permission.InsightsReadOwn] });

@ApiTags('Tutor: insights')
@Controller('tutor')
export class InsightsController {
  constructor(
    private readonly insights: InsightsService,
    private readonly feedback: CourseFeedbackService,
  ) {}

  @Get('insights/courses')
  @TutorRoute(Permission.InsightsReadOwn)
  @ApiOperation({
    summary: 'Enrolments, completions, rating and open reports of every course (T-INS-02)',
  })
  @ApiOkResponse({ type: [CourseInsightsSummaryDto] })
  overview(@CurrentUser('id') tutorId: bigint): Promise<CourseInsightsSummaryDto[]> {
    return this.insights.overview(tutorId);
  }

  @Get('courses/:courseId/insights')
  @insights()
  @ApiOperation({
    summary: 'One course: enrolments, rating, quiz scores and pass rates (T-INS-02, T-INS-03)',
  })
  @ApiOkResponse({ type: CourseInsightsDto })
  course(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<CourseInsightsDto> {
    return this.insights.course(courseId);
  }

  @Get('courses/:courseId/insights/lessons')
  @insights()
  @ApiOperation({ summary: 'Views and completions per lesson (T-INS-05)' })
  @ApiOkResponse({ type: LessonInsightsListDto })
  lessons(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<LessonInsightsListDto> {
    return this.insights.lessons(courseId);
  }

  @Get('courses/:courseId/insights/hardest-questions')
  @insights()
  @ApiOperation({
    summary: 'Questions with the highest wrong-answer rate (T-INS-04)',
    description:
      'Submitted attempts only; unanswered counts as wrong. Includes the wrong option chosen most.',
  })
  @ApiOkResponse({ type: [HardQuestionDto] })
  hardestQuestions(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Query() query: HardestQuestionsQueryDto,
  ): Promise<HardQuestionDto[]> {
    return this.insights.hardestQuestions(courseId, query);
  }

  @Get('courses/:courseId/reviews')
  @insights()
  @ApiOperation({ summary: 'Reviews of a course with replies, newest first (T-INS-01)' })
  @ApiPageResponse(TutorReviewDto)
  reviews(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Query() query: TutorReviewQueryDto,
  ): Promise<PageDto<TutorReviewDto>> {
    return this.feedback.reviews(courseId, query);
  }

  @Put('reviews/:reviewId/reply')
  @TutorCourseRoute({
    resource: 'review',
    param: 'reviewId',
    permissions: [Permission.ReviewReplyOwn],
  })
  @ApiOperation({ summary: 'Reply publicly to a review, or edit the reply (T-INS-07)' })
  @ApiOkResponse({ type: TutorReviewDto })
  saveReply(
    @Param('reviewId', ParseBigIntIdPipe) reviewId: bigint,
    @Body() dto: SaveReviewReplyDto,
  ): Promise<TutorReviewDto> {
    return this.feedback.saveReply(reviewId, dto);
  }

  @Delete('reviews/:reviewId/reply')
  @TutorCourseRoute({
    resource: 'review',
    param: 'reviewId',
    permissions: [Permission.ReviewReplyOwn],
  })
  @ApiOperation({ summary: 'Remove the reply' })
  @ApiOkResponse({ type: TutorReviewDto })
  deleteReply(@Param('reviewId', ParseBigIntIdPipe) reviewId: bigint): Promise<TutorReviewDto> {
    return this.feedback.deleteReply(reviewId);
  }

  @Get('courses/:courseId/reports')
  @TutorCourseRoute({ permissions: [Permission.ReportReadOwnCourses] })
  @ApiOperation({
    summary: 'Problems students reported in a course (T-INS-06)',
    description: 'Newest first. The reporting student is not revealed.',
  })
  @ApiPageResponse(CourseReportDto)
  reports(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Query() query: ReportListQueryDto,
  ): Promise<PageDto<CourseReportDto>> {
    return this.feedback.reports(courseId, query);
  }
}
