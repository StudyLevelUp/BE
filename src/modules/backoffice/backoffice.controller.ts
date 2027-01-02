import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AdminRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ApiPageResponse, type PageDto, PageQueryDto } from '../../common/dto/pagination.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { SerializationGroup } from '../../common/serialization/serialization';
import { TutorInviteResponseDto } from '../auth/dto/auth-response.dto';
import { TutorCourseDto } from '../courses/dto/course.dto';
import { PlaybackDto } from '../media/dto/playback.dto';
import { QualificationDto } from '../qualifications/dto/qualification.dto';
import { BackofficeCoursesService } from './backoffice-courses.service';
import { BackofficeModerationService } from './backoffice-moderation.service';
import { BackofficeTutorsService } from './backoffice-tutors.service';
import {
  BackofficeCourseDto,
  BackofficeFeedbackDto,
  BackofficeReportDto,
  BackofficeReportQueryDto,
  BackofficeReviewDto,
  BackofficeReviewQueryDto,
  BackofficeTutorDto,
  BackofficeTutorSummaryDto,
  CourseDecisionDto,
  CreateTutorInviteDto,
  FeedbackListQueryDto,
  HideReviewDto,
  PendingSubmissionDto,
  TutorListQueryDto,
  UpdateReportStatusDto,
  VerifyQualificationDto,
} from './dto/backoffice.dto';

/**
 * §8.6: the minimal back office. There is no admin app; these endpoints
 * exist so the team never needs raw SQL. Team members sign in with
 * `POST /auth/backoffice/login`.
 */
@ApiTags('Back office: tutors')
@Controller('backoffice')
export class BackofficeTutorsController {
  constructor(private readonly tutors: BackofficeTutorsService) {}

  @Post('tutor-invites')
  @AdminRoute(Permission.TutorInvite)
  @ApiOperation({
    summary: 'Invite a tutor',
    description:
      'Emails the single-use invite link (7 days) to the tutor and returns it. `emailSent` is false when the email failed; the link still works. Inviting the same address again replaces the previous link.',
  })
  @ApiCreatedResponse({ type: TutorInviteResponseDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'ACCOUNT_ALREADY_EXISTS' })
  invite(
    @CurrentUser('id') adminId: bigint,
    @Body() dto: CreateTutorInviteDto,
  ): Promise<TutorInviteResponseDto> {
    return this.tutors.invite(adminId, dto.email);
  }

  @Get('tutors')
  @AdminRoute(Permission.TutorApprove)
  @ApiOperation({ summary: 'Tutors, filterable by approval status (PENDING: oldest first)' })
  @ApiPageResponse(BackofficeTutorSummaryDto)
  list(@Query() query: TutorListQueryDto): Promise<PageDto<BackofficeTutorSummaryDto>> {
    return this.tutors.list(query);
  }

  @Get('tutors/:tutorId')
  @AdminRoute(Permission.TutorApprove)
  @SerializeOptions({ groups: [SerializationGroup.Owner] })
  @ApiOperation({
    summary: 'A tutor with contact details, qualifications (with documents) and courses',
  })
  @ApiOkResponse({ type: BackofficeTutorDto })
  detail(@Param('tutorId', ParseBigIntIdPipe) tutorId: bigint): Promise<BackofficeTutorDto> {
    return this.tutors.detail(tutorId);
  }

  @Post('tutors/:tutorId/approve')
  @AdminRoute(Permission.TutorApprove)
  @HttpCode(HttpStatus.OK)
  @SerializeOptions({ groups: [SerializationGroup.Owner] })
  @ApiOperation({ summary: 'Approve (or reinstate) a tutor (T-AUTH-06)' })
  @ApiOkResponse({ type: BackofficeTutorDto })
  approve(
    @CurrentUser('id') adminId: bigint,
    @Param('tutorId', ParseBigIntIdPipe) tutorId: bigint,
  ): Promise<BackofficeTutorDto> {
    return this.tutors.approve(adminId, tutorId);
  }

  @Post('tutors/:tutorId/suspend')
  @AdminRoute(Permission.TutorSuspend)
  @HttpCode(HttpStatus.OK)
  @SerializeOptions({ groups: [SerializationGroup.Owner] })
  @ApiOperation({
    summary: 'Suspend a tutor',
    description:
      'Their courses and public profile leave the catalogue and they cannot submit or publish. Enrolled students keep access.',
  })
  @ApiOkResponse({ type: BackofficeTutorDto })
  suspend(
    @CurrentUser('id') adminId: bigint,
    @Param('tutorId', ParseBigIntIdPipe) tutorId: bigint,
  ): Promise<BackofficeTutorDto> {
    return this.tutors.suspend(adminId, tutorId);
  }

  @Put('qualifications/:qualificationId/verification')
  @AdminRoute(Permission.QualificationVerify)
  @ApiOperation({ summary: 'Verify or reject a qualification (T-QUA-07 badge)' })
  @ApiOkResponse({ type: QualificationDto })
  verifyQualification(
    @CurrentUser('id') adminId: bigint,
    @Param('qualificationId', ParseBigIntIdPipe) qualificationId: bigint,
    @Body() dto: VerifyQualificationDto,
  ): Promise<QualificationDto> {
    return this.tutors.verifyQualification(adminId, qualificationId, dto.status);
  }
}

@ApiTags('Back office: courses')
@Controller('backoffice')
export class BackofficeCoursesController {
  constructor(private readonly courses: BackofficeCoursesService) {}

  @Get('course-submissions')
  @AdminRoute(Permission.CourseReview)
  @ApiOperation({ summary: 'Courses waiting for review, oldest first' })
  @ApiPageResponse(PendingSubmissionDto)
  queue(@Query() query: PageQueryDto): Promise<PageDto<PendingSubmissionDto>> {
    return this.courses.queue(query);
  }

  @Get('courses/:courseId')
  @AdminRoute(Permission.CourseReview)
  @ApiOperation({ summary: 'A course with its checklist, curriculum and submission history' })
  @ApiOkResponse({ type: BackofficeCourseDto })
  detail(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<BackofficeCourseDto> {
    return this.courses.detail(courseId);
  }

  @Post('courses/:courseId/decision')
  @AdminRoute(Permission.CourseReview, Permission.CoursePublish)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Approve and publish, request changes, or reject (T-PUB-03)',
    description:
      'Only for a SUBMITTED course (409 otherwise). A comment is required unless approving. Approving re-checks the publish checklist (409 COURSE_NOT_READY).',
  })
  @ApiOkResponse({ type: TutorCourseDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  decide(
    @CurrentUser('id') adminId: bigint,
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Body() dto: CourseDecisionDto,
  ): Promise<TutorCourseDto> {
    return this.courses.decide(adminId, courseId, dto);
  }

  @Get('videos/:videoId/playback')
  @AdminRoute(Permission.CourseReview)
  @ApiOperation({ summary: 'Watch a processed video while reviewing a course' })
  @ApiOkResponse({ type: PlaybackDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'VIDEO_NOT_READY' })
  playback(@Param('videoId', ParseBigIntIdPipe) videoId: bigint): Promise<PlaybackDto> {
    return this.courses.videoPlayback(videoId);
  }
}

@ApiTags('Back office: moderation')
@Controller('backoffice')
export class BackofficeModerationController {
  constructor(private readonly moderation: BackofficeModerationService) {}

  @Get('reviews')
  @AdminRoute(Permission.ReviewModerate)
  @ApiOperation({ summary: 'Reviews, newest first; filter by hidden or course' })
  @ApiPageResponse(BackofficeReviewDto)
  reviews(@Query() query: BackofficeReviewQueryDto): Promise<PageDto<BackofficeReviewDto>> {
    return this.moderation.reviews(query);
  }

  @Post('reviews/:reviewId/hide')
  @AdminRoute(Permission.ReviewModerate)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hide a review from everyone; the rating summary is recomputed' })
  @ApiOkResponse({ type: BackofficeReviewDto })
  hide(
    @CurrentUser('id') adminId: bigint,
    @Param('reviewId', ParseBigIntIdPipe) reviewId: bigint,
    @Body() dto: HideReviewDto,
  ): Promise<BackofficeReviewDto> {
    return this.moderation.hideReview(adminId, reviewId, dto.reason);
  }

  @Post('reviews/:reviewId/unhide')
  @AdminRoute(Permission.ReviewModerate)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Show a hidden review again' })
  @ApiOkResponse({ type: BackofficeReviewDto })
  unhide(
    @CurrentUser('id') adminId: bigint,
    @Param('reviewId', ParseBigIntIdPipe) reviewId: bigint,
  ): Promise<BackofficeReviewDto> {
    return this.moderation.unhideReview(adminId, reviewId);
  }

  @Get('reports')
  @AdminRoute(Permission.ReportManage)
  @ApiOperation({ summary: 'Problem reports from students, newest first' })
  @ApiPageResponse(BackofficeReportDto)
  reports(@Query() query: BackofficeReportQueryDto): Promise<PageDto<BackofficeReportDto>> {
    return this.moderation.reports(query);
  }

  @Patch('reports/:reportId')
  @AdminRoute(Permission.ReportManage)
  @ApiOperation({ summary: 'Change the status of a report' })
  @ApiOkResponse({ type: BackofficeReportDto })
  setReportStatus(
    @CurrentUser('id') adminId: bigint,
    @Param('reportId', ParseBigIntIdPipe) reportId: bigint,
    @Body() dto: UpdateReportStatusDto,
  ): Promise<BackofficeReportDto> {
    return this.moderation.setReportStatus(adminId, reportId, dto.status);
  }

  @Get('feedback')
  @AdminRoute(Permission.ReportManage)
  @ApiOperation({ summary: 'Pilot feedback (S-RAT-06), newest first; sender shown by role only' })
  @ApiPageResponse(BackofficeFeedbackDto)
  feedback(@Query() query: FeedbackListQueryDto): Promise<PageDto<BackofficeFeedbackDto>> {
    return this.moderation.feedback(query);
  }
}
