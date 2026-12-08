import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { OwnedResourceContext } from '../../common/authorization/auth-user';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { OwnedResource, ownedCourseId } from '../../common/decorators/owned-resource.decorator';
import { TutorCourseRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ReorderDto } from '../../common/dto/reorder.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import type { OwnedResourceType } from '../../common/guards/ownership/ownership-resolvers';
import { AttachVideoDto, VideoStatusDto } from '../media/dto/video.dto';
import { CurriculumService } from './curriculum.service';
import {
  CreateLessonDto,
  CreateSubunitDto,
  CreateUnitDto,
  CurriculumDto,
  TutorLessonDto,
  UpdateLessonDto,
  UpdateSubunitDto,
  UpdateUnitDto,
} from './dto/curriculum.dto';

const PERMS = [Permission.CurriculumManageOwn];
const route = (resource: OwnedResourceType, param: string, edit?: 'text' | 'structure') =>
  TutorCourseRoute({ resource, param, permissions: PERMS, ...(edit ? { edit } : {}) });

/**
 * Course structure editor (T-STR-01..07). Creating, deleting and reordering,
 * lesson visibility, free preview and display mode are structural; titles,
 * descriptions and syllabus tags are text edits (see DESIGN.md A42).
 */
@ApiTags('Tutor: curriculum')
@Controller('tutor')
export class CurriculumController {
  constructor(private readonly curriculum: CurriculumService) {}

  @Get('courses/:courseId/curriculum')
  @route('course', 'courseId')
  @ApiOperation({ summary: 'Units, subunits and lessons of a course' })
  @ApiOkResponse({ type: CurriculumDto })
  tree(@Param('courseId', ParseBigIntIdPipe) courseId: bigint): Promise<CurriculumDto> {
    return this.curriculum.tree(courseId);
  }

  // --- Units ----------------------------------------------------------------

  @Post('courses/:courseId/units')
  @route('course', 'courseId', 'structure')
  @ApiOperation({ summary: 'Add a unit (T-STR-01)' })
  @ApiCreatedResponse({ type: CurriculumDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  createUnit(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Body() dto: CreateUnitDto,
  ): Promise<CurriculumDto> {
    return this.curriculum.createUnit(courseId, dto);
  }

  @Put('courses/:courseId/units/order')
  @route('course', 'courseId', 'structure')
  @ApiOperation({ summary: 'Reorder units: every unit id in the new order (T-STR-04)' })
  @ApiOkResponse({ type: CurriculumDto })
  reorderUnits(
    @Param('courseId', ParseBigIntIdPipe) courseId: bigint,
    @Body() dto: ReorderDto,
  ): Promise<CurriculumDto> {
    return this.curriculum.reorderUnits(courseId, dto);
  }

  @Patch('units/:unitId')
  @route('unit', 'unitId', 'text')
  @ApiOperation({ summary: 'Rename or retag a unit (T-STR-01, T-STR-05)' })
  @ApiOkResponse({ type: CurriculumDto })
  updateUnit(
    @Param('unitId', ParseBigIntIdPipe) unitId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
    @Body() dto: UpdateUnitDto,
  ): Promise<CurriculumDto> {
    return this.curriculum.updateUnit(unitId, ownedCourseId(owned), dto);
  }

  @Delete('units/:unitId')
  @route('unit', 'unitId', 'structure')
  @ApiOperation({
    summary: 'Delete a unit with everything in it',
    description: '409 CONTENT_HAS_STUDENT_ACTIVITY when students have attempted a quiz inside it.',
  })
  @ApiOkResponse({ type: CurriculumDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  deleteUnit(
    @Param('unitId', ParseBigIntIdPipe) unitId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
  ): Promise<CurriculumDto> {
    return this.curriculum.deleteUnit(unitId, ownedCourseId(owned));
  }

  // --- Subunits -------------------------------------------------------------

  @Post('units/:unitId/subunits')
  @route('unit', 'unitId', 'structure')
  @ApiOperation({ summary: 'Add a subunit (T-STR-02)' })
  @ApiCreatedResponse({ type: CurriculumDto })
  createSubunit(
    @Param('unitId', ParseBigIntIdPipe) unitId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
    @Body() dto: CreateSubunitDto,
  ): Promise<CurriculumDto> {
    return this.curriculum.createSubunit(unitId, ownedCourseId(owned), dto);
  }

  @Put('units/:unitId/subunits/order')
  @route('unit', 'unitId', 'structure')
  @ApiOperation({ summary: 'Reorder the subunits of a unit (T-STR-04)' })
  @ApiOkResponse({ type: CurriculumDto })
  reorderSubunits(
    @Param('unitId', ParseBigIntIdPipe) unitId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
    @Body() dto: ReorderDto,
  ): Promise<CurriculumDto> {
    return this.curriculum.reorderSubunits(unitId, ownedCourseId(owned), dto);
  }

  @Patch('subunits/:subunitId')
  @route('subunit', 'subunitId', 'text')
  @ApiOperation({ summary: 'Rename or retag a subunit' })
  @ApiOkResponse({ type: CurriculumDto })
  updateSubunit(
    @Param('subunitId', ParseBigIntIdPipe) subunitId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
    @Body() dto: UpdateSubunitDto,
  ): Promise<CurriculumDto> {
    return this.curriculum.updateSubunit(subunitId, ownedCourseId(owned), dto);
  }

  @Delete('subunits/:subunitId')
  @route('subunit', 'subunitId', 'structure')
  @ApiOperation({ summary: 'Delete a subunit with its lessons' })
  @ApiOkResponse({ type: CurriculumDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  deleteSubunit(
    @Param('subunitId', ParseBigIntIdPipe) subunitId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
  ): Promise<CurriculumDto> {
    return this.curriculum.deleteSubunit(subunitId, ownedCourseId(owned));
  }

  // --- Lessons --------------------------------------------------------------

  @Post('subunits/:subunitId/lessons')
  @route('subunit', 'subunitId', 'structure')
  @ApiOperation({ summary: 'Add a lesson (T-STR-03)' })
  @ApiCreatedResponse({ type: TutorLessonDto })
  createLesson(
    @Param('subunitId', ParseBigIntIdPipe) subunitId: bigint,
    @Body() dto: CreateLessonDto,
  ): Promise<TutorLessonDto> {
    return this.curriculum.createLesson(subunitId, dto);
  }

  @Put('subunits/:subunitId/lessons/order')
  @route('subunit', 'subunitId', 'structure')
  @ApiOperation({ summary: 'Reorder the lessons of a subunit (T-STR-04)' })
  @ApiOkResponse({ type: CurriculumDto })
  reorderLessons(
    @Param('subunitId', ParseBigIntIdPipe) subunitId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
    @Body() dto: ReorderDto,
  ): Promise<CurriculumDto> {
    return this.curriculum.reorderLessons(subunitId, ownedCourseId(owned), dto);
  }

  @Get('lessons/:lessonId')
  @route('lesson', 'lessonId')
  @ApiOperation({ summary: 'A lesson with its video and attachments' })
  @ApiOkResponse({ type: TutorLessonDto })
  lesson(@Param('lessonId', ParseBigIntIdPipe) lessonId: bigint): Promise<TutorLessonDto> {
    return this.curriculum.lesson(lessonId);
  }

  @Patch('lessons/:lessonId')
  @route('lesson', 'lessonId', 'text')
  @ApiOperation({
    summary: 'Edit a lesson (T-STR-03, T-STR-06, T-STR-07, T-PPQ-01)',
    description:
      'Title and description are text edits. Visibility, free preview and past-paper display mode are structural (409 COURSE_STRUCTURE_LOCKED while published).',
  })
  @ApiOkResponse({ type: TutorLessonDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  updateLesson(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
    @Body() dto: UpdateLessonDto,
  ): Promise<TutorLessonDto> {
    return this.curriculum.updateLesson(lessonId, ownedCourseId(owned), dto);
  }

  @Delete('lessons/:lessonId')
  @route('lesson', 'lessonId', 'structure')
  @ApiOperation({ summary: 'Delete a lesson with its video and attachments' })
  @ApiOkResponse({ type: CurriculumDto })
  @ApiConflictResponse({ type: ErrorResponseDto })
  deleteLesson(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @OwnedResource() owned: OwnedResourceContext,
  ): Promise<CurriculumDto> {
    return this.curriculum.deleteLesson(lessonId, ownedCourseId(owned));
  }

  @Put('lessons/:lessonId/video')
  @route('lesson', 'lessonId', 'structure')
  @ApiOperation({
    summary: 'Attach an uploaded video to the lesson (T-VID-01..03)',
    description:
      'Upload first with /tutor/video-uploads. A replaced video is deleted with its files.',
  })
  @ApiOkResponse({ type: VideoStatusDto })
  @ApiConflictResponse({ type: ErrorResponseDto, description: 'VIDEO_IN_USE, VIDEO_NOT_READY' })
  setVideo(
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @CurrentUser('id') tutorId: bigint,
    @Body() dto: AttachVideoDto,
  ): Promise<VideoStatusDto> {
    return this.curriculum.setLessonVideo(lessonId, tutorId, BigInt(dto.videoId));
  }

  @Delete('lessons/:lessonId/video')
  @route('lesson', 'lessonId', 'structure')
  @ApiOperation({ summary: 'Remove and delete the lesson video (T-VID-09)' })
  @ApiOkResponse({ type: TutorLessonDto })
  removeVideo(@Param('lessonId', ParseBigIntIdPipe) lessonId: bigint): Promise<TutorLessonDto> {
    return this.curriculum.removeLessonVideo(lessonId);
  }
}
