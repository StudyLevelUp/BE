import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
import { ExposeId, ExposeNested, ExposeNullableId } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import {
  CourseStatus,
  QuizStatus,
  ReportCategory,
  ReportStatus,
} from '../../../generated/prisma/enums';

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

export class EnrolmentStatsDto {
  @ApiProperty({ description: 'Students enrolled now' }) @Expose() active!: number;
  @ApiProperty({ description: 'Everyone who ever enrolled' }) @Expose() total!: number;
  @ApiProperty({ description: 'Enrolments that completed the course (sticky)' })
  @Expose()
  completed!: number;
  @ApiProperty({ description: 'completed / total, in percent (0 when nobody enrolled)' })
  @Expose()
  completionRatePercent!: number;
}

export class RatingStatsDto {
  @ApiProperty({ example: 4.6 }) @Expose() average!: number;
  @ApiProperty() @Expose() count!: number;
  @ApiProperty({ type: [Number], description: 'Count of 1★ … 5★, in that order' })
  @Expose()
  stars!: number[];
}

// ---------------------------------------------------------------------------
// T-INS-02: overview of all courses
// ---------------------------------------------------------------------------

export class CourseInsightsSummaryDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ enum: CourseStatus }) @Expose() status!: CourseStatus;
  @ApiProperty({ type: EnrolmentStatsDto })
  @ExposeNested(() => EnrolmentStatsDto)
  enrolments!: EnrolmentStatsDto;
  @ApiProperty({ type: RatingStatsDto })
  @ExposeNested(() => RatingStatsDto)
  rating!: RatingStatsDto;
  @ApiProperty({ description: 'Reports still OPEN or IN_REVIEW' })
  @Expose()
  openReportCount!: number;
}

// ---------------------------------------------------------------------------
// T-INS-02/03: one course
// ---------------------------------------------------------------------------

export class QuizInsightsDto {
  @ExposeId() quizId!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ enum: QuizStatus }) @Expose() status!: QuizStatus;
  @ApiProperty({ description: 'Counts towards course completion' }) @Expose() isRequired!: boolean;
  @ExposeNullableId('Set for practice quizzes') lessonId!: bigint | null;
  @ApiProperty({ description: 'Submitted attempts' }) @Expose() attemptCount!: number;
  @ApiProperty({ description: 'Students with at least one submitted attempt' })
  @Expose()
  studentCount!: number;
  @ApiProperty({ description: 'Students who passed at least once' })
  @Expose()
  studentsPassed!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Mean score of submitted attempts' })
  @Expose()
  averageScorePercent!: number | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Passed attempts / submitted attempts',
  })
  @Expose()
  passRatePercent!: number | null;
  @ApiProperty({
    type: [Number],
    minItems: 10,
    maxItems: 10,
    description: 'Submitted attempts by score: [0-9%, 10-19%, …, 80-89%, 90-100%] (T-INS-03 chart)',
  })
  @Expose()
  scoreDistribution!: number[];
}

export class CourseInsightsDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ enum: CourseStatus }) @Expose() status!: CourseStatus;
  @ApiProperty({ type: EnrolmentStatsDto })
  @ExposeNested(() => EnrolmentStatsDto)
  enrolments!: EnrolmentStatsDto;
  @ApiProperty({ type: RatingStatsDto })
  @ExposeNested(() => RatingStatsDto)
  rating!: RatingStatsDto;
  @ApiProperty({ description: 'Visible reviews without a reply' })
  @Expose()
  unrepliedReviewCount!: number;
  @ApiProperty() @Expose() openReportCount!: number;
  @ApiProperty({ type: [QuizInsightsDto] })
  @ExposeNested(() => QuizInsightsDto)
  quizzes!: QuizInsightsDto[];
}

// ---------------------------------------------------------------------------
// T-INS-05: lessons
// ---------------------------------------------------------------------------

export class LessonInsightsDto {
  @ExposeId() lessonId!: bigint;
  @ApiProperty() @Expose() unitTitle!: string;
  @ApiProperty() @Expose() subunitTitle!: string;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ description: 'Students who opened the lesson at least once' })
  @Expose()
  viewCount!: number;
  @ApiProperty({ description: 'Students who completed it' }) @Expose() completionCount!: number;
  @ApiProperty({ description: 'completionCount / viewCount, in percent' })
  @Expose()
  completionRatePercent!: number;
}

export class LessonInsightsListDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty({ description: 'Students enrolled now, for scale' })
  @Expose()
  activeEnrolments!: number;
  @ApiProperty({ type: [LessonInsightsDto], description: 'In course order' })
  @ExposeNested(() => LessonInsightsDto)
  lessons!: LessonInsightsDto[];
}

// ---------------------------------------------------------------------------
// T-INS-04: hardest questions
// ---------------------------------------------------------------------------

export class HardestQuestionsQueryDto {
  @ApiPropertyOptional({ example: '12', description: 'Only this quiz of the course' })
  @IsOptional()
  @Matches(/^[1-9][0-9]{0,18}$/)
  quizId?: string;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 50, default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 10;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: 1000,
    default: 5,
    description: 'Ignore questions answered fewer times (small samples mislead)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  minAnswers = 5;
}

export class CommonWrongOptionDto {
  @ExposeId() optionId!: bigint;
  @ApiProperty({ example: 'B', description: 'Letter in authoring order' }) @Expose() label!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() optionText!: string | null;
  @ApiProperty({ description: 'Times chosen in submitted attempts' }) @Expose() pickCount!: number;
}

export class HardQuestionDto {
  @ExposeId() questionId!: bigint;
  @ExposeId() quizId!: bigint;
  @ApiProperty() @Expose() quizTitle!: string;
  @ApiProperty({ nullable: true, type: String, description: 'LaTeX allowed' })
  @Expose()
  questionText!: string | null;
  @ApiProperty() @Expose() hasImage!: boolean;
  @ApiProperty({ description: 'Deleted by the tutor after students answered it' })
  @Expose()
  isArchived!: boolean;
  @ApiProperty({ description: 'Times it appeared in a submitted attempt' })
  @Expose()
  answerCount!: number;
  @ApiProperty({ description: 'Wrong or unanswered' }) @Expose() wrongCount!: number;
  @ApiProperty() @Expose() unansweredCount!: number;
  @ApiProperty({ example: 62.5 }) @Expose() wrongRatePercent!: number;
  @ApiProperty({ type: CommonWrongOptionDto, nullable: true })
  @ExposeNested(() => CommonWrongOptionDto)
  mostCommonWrongOption!: CommonWrongOptionDto | null;
}

// ---------------------------------------------------------------------------
// T-INS-01 / T-INS-07: reviews and replies
// ---------------------------------------------------------------------------

export class TutorReviewQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @ApiPropertyOptional({ description: 'true: only replied; false: only unreplied' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  replied?: boolean;
}

export class ReviewReplyDto {
  @ApiProperty() @Expose() body!: string;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty() @Expose() updatedAt!: Date;
}

export class TutorReviewDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ minimum: 1, maximum: 5 }) @Expose() rating!: number;
  @ApiProperty({ nullable: true, type: String }) @Expose() comment!: string | null;
  @ApiProperty({ example: 'Kasun P.', description: 'First name and initial only' })
  @Expose()
  reviewerName!: string;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty() @Expose() updatedAt!: Date;
  @ApiProperty({ type: ReviewReplyDto, nullable: true })
  @ExposeNested(() => ReviewReplyDto)
  reply!: ReviewReplyDto | null;
}

export class SaveReviewReplyDto {
  @ApiProperty({ maxLength: 2000, example: 'ස්තුතියි! ඊළඟ පාඩම් මාලාව ඉක්මනින්.' })
  @IsSafeText(1, 2000)
  body!: string;
}

// ---------------------------------------------------------------------------
// T-INS-06: reported problems
// ---------------------------------------------------------------------------

export const REPORT_TARGET_TYPES = ['LESSON', 'QUIZ_QUESTION', 'PAST_PAPER_QUESTION'] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export class ReportListQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ReportStatus })
  @IsOptional()
  @IsEnum(ReportStatus)
  status?: ReportStatus;
}

export class ReportTargetDto {
  @ApiProperty({ enum: REPORT_TARGET_TYPES }) @Expose() type!: ReportTargetType;
  @ExposeId() id!: bigint;
  @ApiProperty({ description: 'Lesson title, question text (shortened) or "2019 Q4"' })
  @Expose()
  label!: string;
  @ExposeNullableId('Lesson that holds the target, when there is one') lessonId!: bigint | null;
  @ExposeNullableId('Quiz of a reported quiz question') quizId!: bigint | null;
}

/** A report as the tutor sees it: no reporter identity (students are often minors). */
export class CourseReportDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ enum: ReportCategory }) @Expose() category!: ReportCategory;
  @ApiProperty() @Expose() description!: string;
  @ApiProperty({ enum: ReportStatus }) @Expose() status!: ReportStatus;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) @Expose() resolvedAt!: Date | null;
  @ApiProperty({ type: ReportTargetDto })
  @ExposeNested(() => ReportTargetDto)
  target!: ReportTargetDto;
}
