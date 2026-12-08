import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsEnum, IsOptional } from 'class-validator';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
import { ExposeId, ExposeNested, ExposeNullableId } from '../../../common/serialization/expose';
import { CourseCardDto } from '../../catalogue/dto/course-card.dto';
import { SyllabusLabelDto } from '../../subjects/dto/reference.dto';
import { LearningStatus, StudentQuizStatus } from '../learning-status';

export class MyCoursesQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: LearningStatus })
  @IsOptional()
  @IsEnum(LearningStatus)
  status?: LearningStatus;
}

/** One enrolled course on the dashboard (S-DASH-01). */
export class MyCourseDto {
  @ApiProperty({ type: CourseCardDto }) @ExposeNested(() => CourseCardDto) course!: CourseCardDto;
  @ApiProperty({ enum: LearningStatus }) @Expose() status!: LearningStatus;
  @ApiProperty({ minimum: 0, maximum: 100 }) @Expose() progressPercent!: number;
  @ApiProperty() @Expose() lessonsCompleted!: number;
  @ApiProperty() @Expose() lessonsTotal!: number;
  @ApiProperty() @Expose() enrolledAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) @Expose() completedAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) @Expose() lastActivityAt!: Date | null;
  @ApiProperty({
    description: 'The tutor unpublished the course; enrolled students keep access (DESIGN A8)',
  })
  @Expose()
  isUnpublished!: boolean;
}

export class UnitProgressDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() lessonsCompleted!: number;
  @ApiProperty() @Expose() lessonsTotal!: number;
}

/** A quiz with the student's results (S-DASH-02, S-QZ-11). */
export class QuizResultDto {
  @ExposeId() quizId!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() isRequired!: boolean;
  @ExposeNullableId('Set for quizzes attached to a lesson') lessonId!: bigint | null;
  @ApiProperty() @Expose() questionCount!: number;
  @ApiProperty({ enum: StudentQuizStatus }) @Expose() status!: StudentQuizStatus;
  @ApiProperty() @Expose() attemptCount!: number;
  @ApiProperty({ nullable: true, type: Number }) @Expose() bestScorePercent!: number | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() lastScorePercent!: number | null;
  @ApiProperty({ nullable: true, type: Date }) @Expose() lastAttemptAt!: Date | null;
}

/** Progress in one course (S-DASH-02, S-DASH-03). */
export class CourseProgressDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ enum: LearningStatus }) @Expose() status!: LearningStatus;
  @ApiProperty() @Expose() progressPercent!: number;
  @ApiProperty() @Expose() lessonsCompleted!: number;
  @ApiProperty() @Expose() lessonsTotal!: number;
  @ApiProperty() @Expose() requiredQuizzesPassed!: number;
  @ApiProperty() @Expose() requiredQuizzesTotal!: number;
  @ApiProperty({ nullable: true, type: Date, description: 'Set once the course is completed' })
  @Expose()
  completedAt!: Date | null;
  @ApiProperty({ type: [UnitProgressDto] })
  @ExposeNested(() => UnitProgressDto)
  units!: UnitProgressDto[];
  @ApiProperty({ type: [QuizResultDto] })
  @ExposeNested(() => QuizResultDto)
  quizzes!: QuizResultDto[];
}

export class WeakAreaLessonDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
}

/** A subunit where the student answered quiz questions wrongly (S-DASH-04). */
export class WeakAreaDto {
  @ExposeId('Course subunit id') subunitId!: bigint;
  @ApiProperty() @Expose() subunitTitle!: string;
  @ApiProperty() @Expose() unitTitle!: string;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusSubunit!: SyllabusLabelDto | null;
  @ApiProperty({ description: 'Questions still answered wrongly in the latest attempt' })
  @Expose()
  wrongAnswerCount!: number;
  @ApiProperty({ type: [WeakAreaLessonDto], description: 'Lessons to revise' })
  @ExposeNested(() => WeakAreaLessonDto)
  lessons!: WeakAreaLessonDto[];
}

export class WeakAreasDto {
  @ApiProperty({ type: [WeakAreaDto], description: 'Most wrong answers first' })
  @ExposeNested(() => WeakAreaDto)
  areas!: WeakAreaDto[];
  @ApiProperty({ description: 'Wrong answers on questions not linked to any lesson' })
  @Expose()
  unlinkedWrongAnswerCount!: number;
  @ApiProperty({ description: 'Submitted attempts the analysis is based on' })
  @Expose()
  submittedAttempts!: number;
}

/** Where to pick up (S-CAT-07). */
export class ContinueLearningItemDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() courseTitle!: string;
  @ApiProperty() @Expose() courseSlug!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() thumbnailUrl!: string | null;
  @ExposeId() lessonId!: bigint;
  @ApiProperty() @Expose() lessonTitle!: string;
  @ApiProperty() @Expose() resumePositionSeconds!: number;
  @ApiProperty({ nullable: true, type: Number }) @Expose() durationSeconds!: number | null;
  @ApiProperty() @Expose() progressPercent!: number;
}

export class ContinueLearningDto {
  @ApiProperty({
    type: ContinueLearningItemDto,
    nullable: true,
    description: 'null: nothing to resume',
  })
  @ExposeNested(() => ContinueLearningItemDto)
  item!: ContinueLearningItemDto | null;
}

export class StudyDayDto {
  @ApiProperty({ example: '2026-12-08' }) @Expose() date!: string;
  @ApiProperty() @Expose() seconds!: number;
}

/** Study streak and time (S-DASH-05). Days are Sri Lankan calendar days. */
export class StudyStreakDto {
  @ApiProperty() @Expose() currentStreakDays!: number;
  @ApiProperty() @Expose() longestStreakDays!: number;
  @ApiProperty() @Expose() todaySeconds!: number;
  @ApiProperty() @Expose() last7DaysSeconds!: number;
  @ApiProperty({ type: [StudyDayDto], description: 'Days with activity in the last 30 days' })
  @ExposeNested(() => StudyDayDto)
  days!: StudyDayDto[];
}
