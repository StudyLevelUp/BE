import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';
import { ExposeId, ExposeNested, ExposeNullableId } from '../../../common/serialization/expose';
import {
  AttachmentKind,
  CompletionMethod,
  CourseStatus,
  PpqDisplayMode,
} from '../../../generated/prisma/enums';
import { SyllabusLabelDto } from '../../subjects/dto/reference.dto';
import { StudentVideoQuestionDto } from '../../video-questions/dto/video-question.dto';
import { LearningStatus } from '../learning-status';
import { QuizResultDto } from './dashboard.dto';

export class PlayerLessonItemDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: Number }) @Expose() durationSeconds!: number | null;
  @ApiProperty() @Expose() hasVideo!: boolean;
  @ApiProperty({ enum: LearningStatus }) @Expose() status!: LearningStatus;
  @ApiProperty() @Expose() resumePositionSeconds!: number;
}

export class PlayerSubunitDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusSubunit!: SyllabusLabelDto | null;
  @ApiProperty({ type: [PlayerLessonItemDto] })
  @ExposeNested(() => PlayerLessonItemDto)
  lessons!: PlayerLessonItemDto[];
}

export class PlayerUnitDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusUnit!: SyllabusLabelDto | null;
  @ApiProperty({ type: [PlayerSubunitDto] })
  @ExposeNested(() => PlayerSubunitDto)
  subunits!: PlayerSubunitDto[];
}

/** Player sidebar: the whole course with per-item status (S-PLY-01, S-PLY-09). */
export class CourseOutlineDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ enum: [CourseStatus.PUBLISHED, CourseStatus.UNPUBLISHED] })
  @Expose()
  courseStatus!: CourseStatus;
  @ApiProperty() @Expose() progressPercent!: number;
  @ApiProperty() @Expose() lessonsCompleted!: number;
  @ApiProperty() @Expose() lessonsTotal!: number;
  @ApiProperty({ nullable: true, type: Date }) @Expose() completedAt!: Date | null;
  @ExposeNullableId('Lesson to open first: the last one opened, else the first lesson')
  currentLessonId!: bigint | null;
  @ApiProperty({ type: [PlayerUnitDto] })
  @ExposeNested(() => PlayerUnitDto)
  units!: PlayerUnitDto[];
  @ApiProperty({ type: [QuizResultDto] })
  @ExposeNested(() => QuizResultDto)
  quizzes!: QuizResultDto[];
}

export class LessonVideoDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ nullable: true, type: Number }) @Expose() durationSeconds!: number | null;
  @ApiProperty({ example: ['360p', '720p'] }) @Expose() qualities!: string[];
  @ApiProperty({ nullable: true, type: String }) @Expose() thumbnailUrl!: string | null;
}

/** Video chapter (S-PLY-04). */
export class ChapterDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() startSeconds!: number;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusSubunit!: SyllabusLabelDto | null;
}

/** Past-paper question shown on screen (S-PPQ-01, S-PPQ-03). */
export class PastPaperQuestionDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ example: 2019 }) @Expose() paperYear!: number;
  @ApiProperty({ example: 12 }) @Expose() questionNumber!: number;
  @ApiProperty({ nullable: true, type: String }) @Expose() questionText!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Signed URL' })
  @Expose()
  imageUrl!: string | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Jump to the explanation in the video',
  })
  @Expose()
  chapterStartSeconds!: number | null;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusSubunit!: SyllabusLabelDto | null;
}

/** Downloadable attachment (S-PLY-08). */
export class AttachmentDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() displayName!: string;
  @ApiProperty({ enum: AttachmentKind }) @Expose() kind!: AttachmentKind;
  @ApiProperty({ example: 'application/pdf' }) @Expose() mimeType!: string;
  @ApiProperty() @Expose() sizeBytes!: number;
  @ApiProperty({ description: 'Signed download URL (5 minutes)' }) @Expose() downloadUrl!: string;
}

/** Series question document (S-PPQ-02). */
export class QuestionDocumentDto {
  @ApiProperty() @Expose() fileName!: string;
  @ApiProperty({ description: 'Signed download URL (5 minutes)' }) @Expose() downloadUrl!: string;
}

export class LessonPlaceDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
}

export class LessonCourseRefDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() slug!: string;
}

/** The student's progress in a lesson. */
export class LessonProgressDto {
  @ExposeId() lessonId!: bigint;
  @ApiProperty({ enum: LearningStatus }) @Expose() status!: LearningStatus;
  @ApiProperty() @Expose() resumePositionSeconds!: number;
  @ApiProperty() @Expose() furthestPositionSeconds!: number;
  @ApiProperty({ nullable: true, type: Date }) @Expose() completedAt!: Date | null;
  @ApiProperty({ enum: CompletionMethod, nullable: true })
  @Expose()
  completionMethod!: CompletionMethod | null;
  @ApiProperty({ description: 'The whole course is completed' })
  @Expose()
  courseCompleted!: boolean;
}

export class LessonQuizDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() isRequired!: boolean;
  @ApiProperty() @Expose() questionCount!: number;
}

/** Everything the lesson screen shows (S-PLY-02..04, 08, 12; S-PPQ-01..03). */
export class LessonDetailDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() description!: string | null;
  @ApiProperty({ type: LessonCourseRefDto })
  @ExposeNested(() => LessonCourseRefDto)
  course!: LessonCourseRefDto;
  @ApiProperty({ type: LessonPlaceDto }) @ExposeNested(() => LessonPlaceDto) unit!: LessonPlaceDto;
  @ApiProperty({ type: LessonPlaceDto })
  @ExposeNested(() => LessonPlaceDto)
  subunit!: LessonPlaceDto;
  @ApiProperty({
    type: [SyllabusLabelDto],
    description: 'Syllabus unit and subunit labels, inherited from the course structure (S-PLY-03)',
  })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusLabels!: SyllabusLabelDto[];
  @ApiProperty({
    type: LessonVideoDto,
    nullable: true,
    description: 'null when the lesson has no ready video; play it via the playback endpoint',
  })
  @ExposeNested(() => LessonVideoDto)
  video!: LessonVideoDto | null;
  @ApiProperty({ type: [ChapterDto] }) @ExposeNested(() => ChapterDto) chapters!: ChapterDto[];
  @ApiProperty({
    type: [StudentVideoQuestionDto],
    description: 'The video stops at these times and asks, in time order',
  })
  @ExposeNested(() => StudentVideoQuestionDto)
  videoQuestions!: StudentVideoQuestionDto[];
  @ApiProperty({ enum: PpqDisplayMode, description: 'Lesson setting, else the course setting' })
  @Expose()
  ppqDisplayMode!: PpqDisplayMode;
  @ApiProperty({ type: [PastPaperQuestionDto], description: 'Empty in DOCUMENT mode' })
  @ExposeNested(() => PastPaperQuestionDto)
  pastPaperQuestions!: PastPaperQuestionDto[];
  @ApiProperty({
    type: QuestionDocumentDto,
    nullable: true,
    description: 'Series question PDF (DOCUMENT and BOTH modes)',
  })
  @ExposeNested(() => QuestionDocumentDto)
  questionDocument!: QuestionDocumentDto | null;
  @ApiProperty({ type: [AttachmentDto] })
  @ExposeNested(() => AttachmentDto)
  attachments!: AttachmentDto[];
  @ApiProperty({ type: [LessonQuizDto] })
  @ExposeNested(() => LessonQuizDto)
  quizzes!: LessonQuizDto[];
  @ExposeNullableId() previousLessonId!: bigint | null;
  @ExposeNullableId() nextLessonId!: bigint | null;
  @ApiProperty({ type: LessonProgressDto })
  @ExposeNested(() => LessonProgressDto)
  progress!: LessonProgressDto;
}

/** `PUT /student/lessons/:lessonId/progress` heartbeat (S-PLY-07, S-PLY-10). */
export class ProgressHeartbeatDto {
  @ApiProperty({ description: 'Current playback position', example: 754 })
  @IsInt()
  @Min(0)
  @Max(86_400)
  positionSeconds!: number;

  @ApiProperty({
    description: 'Seconds actually watched since the previous heartbeat (study time, S-DASH-05)',
    example: 30,
  })
  @IsInt()
  @Min(0)
  @Max(600)
  watchedSeconds!: number;
}
