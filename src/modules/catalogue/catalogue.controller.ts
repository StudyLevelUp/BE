import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { AuthUser } from '../../common/authorization/auth-user';
import { OptionalAuth, Public } from '../../common/decorators/auth.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApiPageResponse, PageDto } from '../../common/dto/pagination.dto';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { PlaybackDto } from '../media/dto/playback.dto';
import { CatalogueService } from './catalogue.service';
import { CatalogueQueryDto, CourseCardDto } from './dto/course-card.dto';
import { CourseDetailDto } from './dto/course-detail.dto';
import {
  ComingSoonItemDto,
  PublicReviewDto,
  QuoteDto,
  QuoteQueryDto,
  ReviewListQueryDto,
  TutorPublicProfileDto,
} from './dto/public-content.dto';

/** Visitor-accessible catalogue (spec §8.1). */
@ApiTags('Public: catalogue')
@Controller('public')
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueService) {}

  @Get('courses')
  @Public()
  @ApiOperation({
    summary: 'Browse, filter, search and sort published courses (S-CAT-01, 02, 03, 04)',
  })
  @ApiPageResponse(CourseCardDto)
  listCourses(@Query() query: CatalogueQueryDto): Promise<PageDto<CourseCardDto>> {
    return this.catalogue.listCourses(query);
  }

  @Get('courses/:courseRef')
  @OptionalAuth()
  @ApiOperation({
    summary:
      'Course page: overview, preview video, tutor, outline, rating (S-CRS-01..05, S-ENR-03)',
    description:
      'Send the access token (optional) to get `isEnrolled` and unlocked lessons for the student.',
  })
  @ApiParam({ name: 'courseRef', description: 'Course id or slug', example: 'mechanics-2027' })
  @ApiOkResponse({ type: CourseDetailDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  getCourse(
    @Param('courseRef') courseRef: string,
    @CurrentUser({ optional: true }) user: AuthUser | undefined,
  ): Promise<CourseDetailDto> {
    return this.catalogue.getCourse(courseRef, user);
  }

  @Get('courses/:courseId/reviews')
  @OptionalAuth()
  @ApiOperation({ summary: 'Reviews of a course, newest first (S-CRS-05)' })
  @ApiPageResponse(PublicReviewDto)
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  listReviews(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Query() query: ReviewListQueryDto,
    @CurrentUser({ optional: true }) user: AuthUser | undefined,
  ): Promise<PageDto<PublicReviewDto>> {
    return this.catalogue.listReviews(courseId, query, user);
  }

  @Get('lessons/:lessonId/preview-playback')
  @Public()
  @ApiOperation({ summary: 'Watch a free preview lesson without enrolling (T-STR-07)' })
  @ApiOkResponse({ type: PlaybackDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'VIDEO_NOT_READY' })
  getFreePreviewPlayback(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
  ): Promise<PlaybackDto> {
    return this.catalogue.getFreePreviewPlayback(lessonId);
  }

  @Get('coming-soon')
  @Public()
  @ApiOperation({ summary: '"Coming soon" courses and subjects (S-CAT-05)' })
  @ApiOkResponse({ type: [ComingSoonItemDto] })
  listComingSoon(): Promise<ComingSoonItemDto[]> {
    return this.catalogue.listComingSoon();
  }

  @Get('quotes')
  @Public()
  @ApiOperation({ summary: 'Motivational quotes for the home screen or empty states (S-CAT-06)' })
  @ApiOkResponse({ type: [QuoteDto] })
  listQuotes(@Query() query: QuoteQueryDto): Promise<QuoteDto[]> {
    return this.catalogue.listQuotes(query.placement);
  }

  @Get('tutors/:tutorId')
  @Public()
  @ApiOperation({ summary: 'Public tutor profile with published courses (T-PRO-04, T-QUA-07)' })
  @ApiOkResponse({ type: TutorPublicProfileDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  getTutorProfile(
    @Param('tutorId', ParseBigIntIdPipe) tutorId: bigint,
  ): Promise<TutorPublicProfileDto> {
    return this.catalogue.getTutorProfile(tutorId);
  }
}
