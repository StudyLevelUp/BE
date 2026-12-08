import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  type ApiBodyOptions,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { TutorCourseRoute, TutorRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { DOCUMENT_FIELD } from '../media/documents/document-upload.service';
import { AttachVideoDto, VideoStatusDto } from '../media/dto/video.dto';
import { IMAGE_FIELD } from '../media/images/image-upload.service';
import { CourseDuplicationService } from './course-duplication.service';
import { CoursePublishingService } from './course-publishing.service';
import { CoursesService } from './courses.service';
import {
  CourseSubmissionDto,
  CreateCourseDto,
  ReadinessDto,
  TutorCourseDto,
  TutorCourseSummaryDto,
  UpdateCourseDto,
} from './dto/course.dto';

const fileBody = (field: string): ApiBodyOptions => ({
  schema: {
    type: 'object',
    required: [field],
    properties: { [field]: { type: 'string', format: 'binary' } },
  },
});

const read = () => TutorCourseRoute({ permissions: [Permission.CourseReadOwn] });
const textEdit = () =>
  TutorCourseRoute({ permissions: [Permission.CourseUpdateOwn], edit: 'text' });

@ApiTags('Tutor: courses')
@Controller('tutor/courses')
export class CoursesController {
  constructor(
    private readonly courses: CoursesService,
    private readonly publishing: CoursePublishingService,
    private readonly duplication: CourseDuplicationService,
  ) {}

  @Get()
  @TutorRoute(Permission.CourseReadOwn)
  @ApiOperation({ summary: 'My courses with status, enrolments and rating (T-CRS-06)' })
  @ApiOkResponse({ type: [TutorCourseSummaryDto] })
  list(@CurrentUser('id') tutorId: bigint): Promise<TutorCourseSummaryDto[]> {
    return this.courses.list(tutorId);
  }

  @Post()
  @TutorRoute(Permission.CourseCreate)
  @ApiOperation({ summary: 'Create a draft course (T-CRS-01)' })
  @ApiCreatedResponse({ type: TutorCourseDto })
  create(
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: CreateCourseDto,
  ): Promise<TutorCourseDto> {
    return this.courses.create(tutorId, dto);
  }

  @Get(':courseId')
  @read()
  @ApiOperation({ summary: 'A course with everything the editor needs' })
  @ApiOkResponse({ type: TutorCourseDto })
  get(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<TutorCourseDto> {
    return this.courses.get(courseId);
  }

  @Patch(':courseId')
  @textEdit()
  @ApiOperation({
    summary: 'Edit course details (T-CRS-02)',
    description:
      'Title, descriptions and learning outcomes are text edits (allowed while published). Subject, exam year, stream, medium and past-paper display mode are structural.',
  })
  @ApiOkResponse({ type: TutorCourseDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  update(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Body() dto: UpdateCourseDto,
  ): Promise<TutorCourseDto> {
    return this.courses.update(courseId, dto);
  }

  @Delete(':courseId')
  @TutorCourseRoute({ permissions: [Permission.CourseDeleteOwn] })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a course that was never published (T-CRS-03)',
    description: 'Published courses return 409 COURSE_DELETE_NOT_ALLOWED: unpublish them instead.',
  })
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorResponseDto })
  remove(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<void> {
    return this.courses.remove(courseId);
  }

  @Post(':courseId/duplicate')
  @TutorCourseRoute({ permissions: [Permission.CourseCreate, Permission.CourseReadOwn] })
  @ApiOperation({
    summary: 'Duplicate as a new draft (T-CRS-07)',
    description:
      'Deep copy in one transaction. Videos are not copied; those lessons become drafts.',
  })
  @ApiCreatedResponse({ type: TutorCourseDto })
  duplicate(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<TutorCourseDto> {
    return this.duplication.duplicate(courseId);
  }

  @Put(':courseId/thumbnail')
  @textEdit()
  @UseInterceptors(FileInterceptor(IMAGE_FIELD))
  @ApiOperation({ summary: 'Upload or replace the thumbnail (T-CRS-04)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileBody(IMAGE_FIELD))
  @ApiOkResponse({ type: TutorCourseDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  setThumbnail(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @CurrentUser('id') tutorId: bigint,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<TutorCourseDto> {
    return this.courses.setThumbnail(courseId, tutorId, file);
  }

  @Delete(':courseId/thumbnail')
  @textEdit()
  @ApiOperation({ summary: 'Remove the thumbnail' })
  @ApiOkResponse({ type: TutorCourseDto })
  removeThumbnail(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<TutorCourseDto> {
    return this.courses.removeThumbnail(courseId);
  }

  @Put(':courseId/question-document')
  @textEdit()
  @UseInterceptors(FileInterceptor(DOCUMENT_FIELD))
  @ApiOperation({ summary: 'Upload or replace the series question PDF (T-VID-08)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileBody(DOCUMENT_FIELD))
  @ApiOkResponse({ type: TutorCourseDto })
  @ApiUnsupportedMediaTypeResponse({ type: ErrorResponseDto })
  setQuestionDocument(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @CurrentUser('id') tutorId: bigint,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<TutorCourseDto> {
    return this.courses.setQuestionDocument(courseId, tutorId, file);
  }

  @Delete(':courseId/question-document')
  @textEdit()
  @ApiOperation({ summary: 'Remove the series question PDF' })
  @ApiOkResponse({ type: TutorCourseDto })
  removeQuestionDocument(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
  ): Promise<TutorCourseDto> {
    return this.courses.removeQuestionDocument(courseId);
  }

  @Put(':courseId/preview-video')
  @textEdit()
  @ApiOperation({
    summary: 'Use an uploaded video as the course preview (T-CRS-05)',
    description: 'Upload first with /tutor/video-uploads. A previous preview video is deleted.',
  })
  @ApiOkResponse({ type: VideoStatusDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'VIDEO_IN_USE, VIDEO_NOT_READY' })
  setPreviewVideo(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: AttachVideoDto,
  ): Promise<VideoStatusDto> {
    return this.courses.setPreviewVideo(courseId, tutorId, BigInt(dto.videoId));
  }

  @Delete(':courseId/preview-video')
  @textEdit()
  @ApiOperation({ summary: 'Remove and delete the preview video' })
  @ApiOkResponse({ type: TutorCourseDto })
  removePreviewVideo(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
  ): Promise<TutorCourseDto> {
    return this.courses.removePreviewVideo(courseId);
  }

  @Get(':courseId/readiness')
  @read()
  @ApiOperation({ summary: 'Publish checklist (T-PUB-01)' })
  @ApiOkResponse({ type: ReadinessDto })
  readiness(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<ReadinessDto> {
    return this.publishing.readiness(courseId);
  }

  @Post(':courseId/submit')
  @TutorCourseRoute({ permissions: [Permission.CourseSubmitOwn], approvedOnly: true })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Submit for review (T-PUB-02)',
    description:
      'Approved tutors only. 409 COURSE_NOT_READY lists the failing checklist items; 409 COURSE_INVALID_STATUS_TRANSITION for a wrong status.',
  })
  @ApiOkResponse({ type: TutorCourseDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  submit(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<TutorCourseDto> {
    return this.publishing.submit(courseId);
  }

  @Post(':courseId/withdraw')
  @TutorCourseRoute({ permissions: [Permission.CourseSubmitOwn] })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Withdraw a submission before the team decides' })
  @ApiOkResponse({ type: TutorCourseDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  withdraw(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<TutorCourseDto> {
    return this.publishing.withdraw(courseId);
  }

  @Post(':courseId/unpublish')
  @TutorCourseRoute({ permissions: [Permission.CourseUnpublishOwn] })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Unpublish (T-PUB-04, T-CRS-03)',
    description:
      'Leaves the catalogue; enrolled students keep access. Structural edits become possible.',
  })
  @ApiOkResponse({ type: TutorCourseDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  unpublish(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<TutorCourseDto> {
    return this.publishing.unpublish(courseId);
  }

  @Post(':courseId/republish')
  @TutorCourseRoute({ permissions: [Permission.CourseSubmitOwn], approvedOnly: true })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Publish an unpublished course again (T-PUB-05)',
    description: 'Only without structural changes; otherwise submit it for review.',
  })
  @ApiOkResponse({ type: TutorCourseDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  republish(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<TutorCourseDto> {
    return this.publishing.republish(courseId);
  }

  @Get(':courseId/submissions')
  @read()
  @ApiOperation({ summary: "Submission history with the team's comments (T-PUB-03)" })
  @ApiOkResponse({ type: [CourseSubmissionDto] })
  submissions(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
  ): Promise<CourseSubmissionDto[]> {
    return this.publishing.submissions(courseId);
  }
}
