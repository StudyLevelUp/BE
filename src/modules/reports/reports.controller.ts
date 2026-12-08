import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StudentRoute, TutorRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ApiPageResponse, PageDto, PageQueryDto } from '../../common/dto/pagination.dto';
import {
  CreateFeedbackDto,
  CreateProblemReportDto,
  FeedbackReceiptDto,
  ProblemReportDto,
} from './dto/report.dto';
import { ReportsService } from './reports.service';

@ApiTags('Reports & feedback')
@Controller()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post('student/reports')
  @StudentRoute(Permission.ReportCreate)
  @ApiOperation({
    summary: 'Report a problem with a lesson or question (S-RAT-05)',
    description: 'Send exactly one of lessonId, quizQuestionId, pastPaperQuestionId.',
  })
  @ApiCreatedResponse({ type: ProblemReportDto })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'REPORT_TARGET_INVALID' })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  createReport(
    @CurrentUser('id') studentId: bigint,
    @Body() dto: CreateProblemReportDto,
  ): Promise<ProblemReportDto> {
    return this.reports.createReport(studentId, dto);
  }

  @Get('student/reports')
  @StudentRoute(Permission.ReportCreate)
  @ApiOperation({ summary: 'My problem reports and their status' })
  @ApiPageResponse(ProblemReportDto)
  listMine(
    @CurrentUser('id') studentId: bigint,
    @Query() query: PageQueryDto,
  ): Promise<PageDto<ProblemReportDto>> {
    return this.reports.listMine(studentId, query);
  }

  @Post('student/feedback')
  @StudentRoute(Permission.FeedbackCreate)
  @ApiOperation({ summary: 'Pilot feedback about the app (S-RAT-06)' })
  @ApiCreatedResponse({ type: FeedbackReceiptDto })
  studentFeedback(
    @CurrentUser('id') userId: bigint,
    @Body() dto: CreateFeedbackDto,
  ): Promise<FeedbackReceiptDto> {
    return this.reports.createFeedback(userId, dto);
  }

  @Post('tutor/feedback')
  @TutorRoute(Permission.FeedbackCreate)
  @ApiOperation({ summary: 'Pilot feedback about the tutor app' })
  @ApiCreatedResponse({ type: FeedbackReceiptDto })
  tutorFeedback(
    @CurrentUser('id') userId: bigint,
    @Body() dto: CreateFeedbackDto,
  ): Promise<FeedbackReceiptDto> {
    return this.reports.createFeedback(userId, dto);
  }
}
