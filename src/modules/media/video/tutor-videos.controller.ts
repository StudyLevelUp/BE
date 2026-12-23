import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { Permission } from '../../../common/authorization/permission.enum';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { TutorCourseRoute, TutorRoute } from '../../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../../common/dto/error-response.dto';
import { ParseBigIntIdPipe } from '../../../common/pipes/parse-bigint-id.pipe';
import { PlaybackDto } from '../dto/playback.dto';
import {
  CompleteVideoUploadDto,
  DirectVideoUploadDto,
  InitiateVideoUploadDto,
  PartUrlsDto,
  PartUrlsRequestDto,
  UploadSessionDto,
  VideoStatusDto,
  VideoUploadOptionsDto,
} from '../dto/video.dto';
import { VideoLibraryService } from './video-library.service';
import { VideoUploadsService } from './video-uploads.service';

const media = [Permission.MediaUpload];
const uploadRoute = () =>
  TutorCourseRoute({ resource: 'uploadSession', param: 'uploadId', permissions: media });

@ApiTags('Tutor: video uploads')
@Controller('tutor')
export class TutorVideosController {
  constructor(
    private readonly uploads: VideoUploadsService,
    private readonly library: VideoLibraryService,
  ) {}

  @Get('video-uploads/options')
  @TutorRoute(...media)
  @ApiOperation({
    summary: 'How to upload a video: to our storage or straight to Mux',
    description:
      'Ask before each upload. `storage`: POST /tutor/video-uploads (resumable parts). `mux`: POST /tutor/video-uploads/direct.',
  })
  @ApiOkResponse({ type: VideoUploadOptionsDto })
  options(): VideoUploadOptionsDto {
    return this.uploads.options();
  }

  @Post('video-uploads/direct')
  @TutorRoute(...media)
  @ApiOperation({
    summary: 'Start a direct upload to Mux (MUX_DIRECT_UPLOAD)',
    description:
      'Creates the video (UPLOADING) and a one-time Mux upload link. PUT the file to `uploadUrl`, then poll GET /tutor/videos/{videoId}: PROCESSING once Mux has the file, then READY. Attach it to a lesson once it is PROCESSING or READY.',
  })
  @ApiCreatedResponse({ type: DirectVideoUploadDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'DIRECT_UPLOAD_DISABLED' })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  initiateDirect(
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: InitiateVideoUploadDto,
  ): Promise<DirectVideoUploadDto> {
    return this.uploads.initiateDirect(tutorId, dto);
  }

  @Post('video-uploads/direct/:videoId/complete')
  @TutorCourseRoute({ resource: 'video', param: 'videoId', permissions: media })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Tell the API a direct upload to Mux has finished',
    description:
      'Call after the browser has sent the whole file. Safe to retry. Returns the video status: UPLOADING while Mux is still receiving the file (call again in a few seconds), then PROCESSING or READY.',
  })
  @ApiOkResponse({ type: VideoStatusDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'UPLOAD_INVALID' })
  completeDirect(@Param('videoId', ParseBigIntIdPipe) videoId: bigint): Promise<VideoStatusDto> {
    return this.uploads.completeDirect(videoId);
  }

  @Post('video-uploads/direct/:videoId/abort')
  @TutorCourseRoute({ resource: 'video', param: 'videoId', permissions: media })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Cancel a direct upload Mux has not received yet; the video is deleted',
  })
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'UPLOAD_SESSION_CLOSED' })
  abortDirect(@Param('videoId', ParseBigIntIdPipe) videoId: bigint): Promise<void> {
    return this.uploads.abortDirect(videoId);
  }

  @Post('video-uploads')
  @TutorRoute(...media)
  @ApiOperation({
    summary: 'Start a resumable video upload (T-VID-01)',
    description:
      'Creates the video (UPLOADING) and an S3 multipart upload. Request part URLs, PUT each part directly to storage, then complete. Attach the video to a lesson or as the course preview afterwards.',
  })
  @ApiCreatedResponse({ type: UploadSessionDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  initiate(
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: InitiateVideoUploadDto,
  ): Promise<UploadSessionDto> {
    return this.uploads.initiate(tutorId, dto);
  }

  @Get('video-uploads/:uploadId')
  @uploadRoute()
  @ApiOperation({ summary: 'Upload state with the parts already received, to resume (T-VID-03)' })
  @ApiOkResponse({ type: UploadSessionDto })
  get(@Param('uploadId', new ParseUUIDPipe()) uploadId: string): Promise<UploadSessionDto> {
    return this.uploads.get(uploadId);
  }

  @Post('video-uploads/:uploadId/part-urls')
  @uploadRoute()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Presigned URLs for up to 100 parts (T-VID-01)' })
  @ApiOkResponse({ type: PartUrlsDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'UPLOAD_SESSION_CLOSED' })
  partUrls(
    @Param('uploadId', new ParseUUIDPipe()) uploadId: string,
    @Body() dto: PartUrlsRequestDto,
  ): Promise<PartUrlsDto> {
    return this.uploads.partUrls(uploadId, dto);
  }

  @Post('video-uploads/:uploadId/complete')
  @uploadRoute()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Finish the upload and start processing (T-VID-02, T-VID-06)',
    description: 'Safe to retry: after success it returns the video status again.',
  })
  @ApiOkResponse({ type: VideoStatusDto })
  complete(
    @Param('uploadId', new ParseUUIDPipe()) uploadId: string,
    @Body() dto: CompleteVideoUploadDto,
  ): Promise<VideoStatusDto> {
    return this.uploads.complete(uploadId, dto);
  }

  @Post('video-uploads/:uploadId/abort')
  @uploadRoute()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cancel the upload; the uploaded parts and the video are deleted' })
  @ApiNoContentResponse()
  abort(@Param('uploadId', new ParseUUIDPipe()) uploadId: string): Promise<void> {
    return this.uploads.abort(uploadId);
  }

  @Get('videos/:videoId')
  @TutorCourseRoute({ resource: 'video', param: 'videoId', permissions: media })
  @ApiOperation({ summary: 'Processing status of a video (T-VID-06, T-VID-09)' })
  @ApiOkResponse({ type: VideoStatusDto })
  status(@Param('videoId', ParseBigIntIdPipe) videoId: bigint): Promise<VideoStatusDto> {
    return this.library.status(videoId);
  }

  @Get('videos/:videoId/playback')
  @TutorCourseRoute({ resource: 'video', param: 'videoId', permissions: media })
  @ApiOperation({
    summary: 'Watch my processed video, e.g. to place chapter marks (T-VID-04)',
  })
  @ApiOkResponse({ type: PlaybackDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'VIDEO_NOT_READY' })
  playback(@Param('videoId', ParseBigIntIdPipe) videoId: bigint): Promise<PlaybackDto> {
    return this.library.tutorPlayback(videoId);
  }
}
