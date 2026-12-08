import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentEnrolment } from '../../common/decorators/current-enrolment.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StudentEnrolledRoute, StudentRoute } from '../../common/decorators/route.decorators';
import { ApiPageResponse, PageDto } from '../../common/dto/pagination.dto';
import { DashboardService } from './dashboard.service';
import {
  ContinueLearningDto,
  CourseProgressDto,
  MyCourseDto,
  MyCoursesQueryDto,
  StudyStreakDto,
  WeakAreasDto,
} from './dto/dashboard.dto';

@ApiTags('Student: dashboard')
@Controller('student')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('continue-learning')
  @StudentRoute(Permission.ProgressReadOwn)
  @ApiOperation({ summary: 'Last course, lesson and resume position (S-CAT-07)' })
  @ApiOkResponse({ type: ContinueLearningDto })
  getContinueLearning(@CurrentUser('id') studentId: bigint): Promise<ContinueLearningDto> {
    return this.dashboard.getContinueLearning(studentId);
  }

  @Get('courses')
  @StudentRoute(Permission.ProgressReadOwn)
  @ApiOperation({ summary: 'My courses with progress and status (S-DASH-01)' })
  @ApiPageResponse(MyCourseDto)
  listMyCourses(
    @CurrentUser('id') studentId: bigint,
    @Query() query: MyCoursesQueryDto,
  ): Promise<PageDto<MyCourseDto>> {
    return this.dashboard.listMyCourses(studentId, query);
  }

  @Get('courses/:courseId/progress')
  @StudentEnrolledRoute('course', 'courseId', Permission.ProgressReadOwn)
  @ApiOperation({
    summary: 'Progress in a course: units, quiz results, completion (S-DASH-02, S-DASH-03)',
  })
  @ApiOkResponse({ type: CourseProgressDto })
  getCourseProgress(@CurrentEnrolment() enrolment: EnrolmentContext): Promise<CourseProgressDto> {
    return this.dashboard.getCourseProgress(enrolment);
  }

  @Get('courses/:courseId/weak-areas')
  @StudentEnrolledRoute('course', 'courseId', Permission.ProgressReadOwn)
  @ApiOperation({
    summary: 'Weak areas from wrong quiz answers, with lessons to revise (S-DASH-04)',
  })
  @ApiOkResponse({ type: WeakAreasDto })
  getWeakAreas(@CurrentEnrolment() enrolment: EnrolmentContext): Promise<WeakAreasDto> {
    return this.dashboard.getWeakAreas(enrolment);
  }

  @Get('study-streak')
  @StudentRoute(Permission.ProgressReadOwn)
  @ApiOperation({ summary: 'Study streak and study time (S-DASH-05)' })
  @ApiOkResponse({ type: StudyStreakDto })
  getStudyStreak(@CurrentUser('id') studentId: bigint): Promise<StudyStreakDto> {
    return this.dashboard.getStudyStreak(studentId);
  }
}
