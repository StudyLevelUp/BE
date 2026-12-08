import { Body, Controller, Delete, Get, Param, Put } from '@nestjs/common';
import { ApiConflictResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentEnrolment } from '../../common/decorators/current-enrolment.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StudentEnrolledRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { HeartbeatRateLimit } from '../../common/throttling/throttling';
import { PlaybackDto } from '../media/dto/playback.dto';
import {
  CourseOutlineDto,
  LessonDetailDto,
  LessonProgressDto,
  ProgressHeartbeatDto,
} from './dto/player.dto';
import { PlayerService } from './player.service';

/**
 * Course player. Every route needs an active enrolment in the course
 * (EnrolmentGuard): other students' or hidden content is 404, visible
 * content without enrolment is 403 ENROLMENT_REQUIRED.
 */
@ApiTags('Student: player')
@Controller('student')
export class PlayerController {
  constructor(private readonly player: PlayerService) {}

  @Get('courses/:courseId/outline')
  @StudentEnrolledRoute('course', 'courseId', Permission.LessonReadEnrolled)
  @ApiOperation({ summary: 'Course outline with lesson and quiz status (S-PLY-01, S-PLY-09)' })
  @ApiOkResponse({ type: CourseOutlineDto })
  getOutline(@CurrentEnrolment() enrolment: EnrolmentContext): Promise<CourseOutlineDto> {
    return this.player.getOutline(enrolment);
  }

  @Get('lessons/:lessonId')
  @StudentEnrolledRoute('lesson', 'lessonId', Permission.LessonReadEnrolled)
  @ApiOperation({
    summary:
      'Lesson: syllabus labels, chapters, past-paper questions, attachments, previous/next ' +
      '(S-PLY-02, 03, 04, 08, 12; S-PPQ-01..03)',
  })
  @ApiOkResponse({ type: LessonDetailDto })
  getLesson(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
  ): Promise<LessonDetailDto> {
    return this.player.getLesson(enrolment, lessonId);
  }

  @Get('lessons/:lessonId/playback')
  @StudentEnrolledRoute('lesson', 'lessonId', Permission.LessonReadEnrolled)
  @ApiOperation({ summary: 'Signed HLS playback URL with quality variants (S-PLY-06, S-PLY-13)' })
  @ApiOkResponse({ type: PlaybackDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'VIDEO_NOT_READY' })
  getPlayback(@Param('lessonId', ParseBigIntIdPipe) lessonId: bigint): Promise<PlaybackDto> {
    return this.player.getPlayback(lessonId);
  }

  @Put('lessons/:lessonId/progress')
  @StudentEnrolledRoute('lesson', 'lessonId', Permission.ProgressUpdateOwn)
  @HeartbeatRateLimit()
  @ApiOperation({
    summary:
      'Progress heartbeat: resume position, auto-complete at the threshold (S-PLY-07, S-PLY-10)',
    description:
      'Idempotent; send every 15-60 seconds while playing and on pause. `watchedSeconds` counts ' +
      'towards study time (at most 120 seconds per heartbeat).',
  })
  @ApiOkResponse({ type: LessonProgressDto })
  recordHeartbeat(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @CurrentUser('id') studentId: bigint,
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @Body() dto: ProgressHeartbeatDto,
  ): Promise<LessonProgressDto> {
    return this.player.recordHeartbeat(enrolment, studentId, lessonId, dto);
  }

  @Put('lessons/:lessonId/completion')
  @StudentEnrolledRoute('lesson', 'lessonId', Permission.ProgressUpdateOwn)
  @ApiOperation({ summary: 'Mark a lesson as complete (S-PLY-10)' })
  @ApiOkResponse({ type: LessonProgressDto })
  markComplete(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
  ): Promise<LessonProgressDto> {
    return this.player.markComplete(enrolment, lessonId);
  }

  @Delete('lessons/:lessonId/completion')
  @StudentEnrolledRoute('lesson', 'lessonId', Permission.ProgressUpdateOwn)
  @ApiOperation({ summary: 'Mark a lesson as not complete (S-PLY-10, S-PLY-11)' })
  @ApiOkResponse({ type: LessonProgressDto })
  markIncomplete(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
  ): Promise<LessonProgressDto> {
    return this.player.markIncomplete(enrolment, lessonId);
  }
}
