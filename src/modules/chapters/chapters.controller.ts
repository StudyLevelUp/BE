import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Permission } from '../../common/authorization/permission.enum';
import { TutorCourseRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { ChaptersService } from './chapters.service';
import { CreateChapterDto, UpdateChapterDto, VideoChaptersDto } from './dto/chapter.dto';

const PERMS = [Permission.CurriculumManageOwn];

/** Chapter marks are text edits: allowed on published courses, not while in review. */
@ApiTags('Tutor: chapters')
@Controller('tutor')
export class ChaptersController {
  constructor(private readonly chapters: ChaptersService) {}

  @Get('videos/:videoId/chapters')
  @TutorCourseRoute({ resource: 'video', param: 'videoId', permissions: PERMS })
  @ApiOperation({ summary: 'Chapters of a video in time order' })
  @ApiOkResponse({ type: VideoChaptersDto })
  list(@Param('videoId', ParseBigIntIdPipe) videoId: bigint): Promise<VideoChaptersDto> {
    return this.chapters.list(videoId);
  }

  @Post('videos/:videoId/chapters')
  @TutorCourseRoute({ resource: 'video', param: 'videoId', permissions: PERMS, edit: 'text' })
  @ApiOperation({
    summary: 'Add a chapter mark (T-VID-04, T-VID-05)',
    description:
      'The video must be READY; startSeconds must be less than its duration and unique (409 CHAPTER_TIME_TAKEN).',
  })
  @ApiCreatedResponse({ type: VideoChaptersDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: 'CHAPTER_TIME_TAKEN, VIDEO_NOT_READY',
  })
  create(
    @Param('videoId', ParseBigIntIdPipe) videoId: bigint,
    @Body() dto: CreateChapterDto,
  ): Promise<VideoChaptersDto> {
    return this.chapters.create(videoId, dto);
  }

  @Patch('chapters/:chapterId')
  @TutorCourseRoute({ resource: 'chapter', param: 'chapterId', permissions: PERMS, edit: 'text' })
  @ApiOperation({ summary: 'Edit a chapter' })
  @ApiOkResponse({ type: VideoChaptersDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  update(
    @Param('chapterId', ParseBigIntIdPipe) chapterId: bigint,
    @Body() dto: UpdateChapterDto,
  ): Promise<VideoChaptersDto> {
    return this.chapters.update(chapterId, dto);
  }

  @Delete('chapters/:chapterId')
  @TutorCourseRoute({ resource: 'chapter', param: 'chapterId', permissions: PERMS, edit: 'text' })
  @ApiOperation({ summary: 'Delete a chapter; a linked past-paper question stays, unlinked' })
  @ApiOkResponse({ type: VideoChaptersDto })
  remove(@Param('chapterId', ParseBigIntIdPipe) chapterId: bigint): Promise<VideoChaptersDto> {
    return this.chapters.remove(chapterId);
  }
}
