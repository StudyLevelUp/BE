import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { Matches, ValidateIf } from 'class-validator';
import { ExposeId, ExposeNested, ExposeNullableId } from '../../../common/serialization/expose';
import { StudentQuizStatus } from '../../progress/learning-status';

/**
 * An answer option as students see it while answering. It deliberately has
 * no `isCorrect`: with `excludeExtraneousValues`, a field that is not
 * declared here can never reach the response (spec §5.2, unit-tested).
 */
export class StudentQuizOptionDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ nullable: true, type: String, description: 'May contain LaTeX (T-QZ-08)' })
  @Expose()
  optionText!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() imageUrl!: string | null;
}

/** A question while answering: no correct answer, no explanation. */
export class StudentQuizQuestionDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ description: 'Number shown to the student (shuffled order)' })
  @Expose()
  number!: number;
  @ApiProperty({ nullable: true, type: String, description: 'May contain LaTeX (T-QZ-08)' })
  @Expose()
  questionText!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() imageUrl!: string | null;
  @ApiProperty({ type: [StudentQuizOptionDto] })
  @ExposeNested(() => StudentQuizOptionDto)
  options!: StudentQuizOptionDto[];
  @ExposeNullableId('Saved answer (autosave, S-QZ-03)') selectedOptionId!: bigint | null;
}

/** Quiz start screen (S-QZ-01, S-QZ-11). */
export class QuizOverviewDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() instructions!: string | null;
  @ExposeNullableId() courseId!: bigint | null;
  @ExposeNullableId() lessonId!: bigint | null;
  @ApiProperty({ description: 'Required for course completion' }) @Expose() isRequired!: boolean;
  @ApiProperty({ example: 80 }) @Expose() passMarkPercent!: number;
  @ApiProperty() @Expose() questionCount!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'S-QZ-13' })
  @Expose()
  timeLimitSeconds!: number | null;
  @ApiProperty({ enum: StudentQuizStatus }) @Expose() status!: StudentQuizStatus;
  @ApiProperty() @Expose() attemptCount!: number;
  @ApiProperty({ nullable: true, type: Number }) @Expose() bestScorePercent!: number | null;
  @ExposeNullableId('Resume this attempt instead of starting a new one') openAttemptId!:
    bigint | null;
}

/** An attempt in progress (S-QZ-02, S-QZ-03, S-QZ-13). */
export class AttemptDto {
  @ExposeId() id!: bigint;
  @ExposeId() quizId!: bigint;
  @ApiProperty() @Expose() quizTitle!: string;
  @ApiProperty() @Expose() attemptNumber!: number;
  @ApiProperty() @Expose() startedAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) @Expose() deadlineAt!: Date | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Seconds left; null without a time limit',
  })
  @Expose()
  remainingSeconds!: number | null;
  @ApiProperty() @Expose() passMarkPercent!: number;
  @ApiProperty() @Expose() answeredCount!: number;
  @ApiProperty({ type: [StudentQuizQuestionDto] })
  @ExposeNested(() => StudentQuizQuestionDto)
  questions!: StudentQuizQuestionDto[];
}

/** `PUT /student/attempts/:attemptId/answers/:questionId` (S-QZ-03). */
export class SaveAnswerDto {
  @ApiProperty({
    nullable: true,
    type: String,
    example: '57',
    description: 'Chosen option id; null clears the answer',
  })
  @ValidateIf((_, value) => value !== null)
  @Matches(/^[1-9][0-9]{0,18}$/, { message: 'Choose one of the answer options.' })
  selectedOptionId!: string | null;
}

export class SavedAnswerDto {
  @ExposeId() questionId!: bigint;
  @ExposeNullableId() selectedOptionId!: bigint | null;
  @ApiProperty({ nullable: true, type: Date }) @Expose() answeredAt!: Date | null;
  @ApiProperty() @Expose() answeredCount!: number;
  @ApiProperty({ nullable: true, type: Number }) @Expose() remainingSeconds!: number | null;
}

export class SuggestedLessonDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
}

/** Result of a submitted attempt (S-QZ-04..08). */
export class AttemptResultDto {
  @ExposeId() attemptId!: bigint;
  @ExposeId() quizId!: bigint;
  @ApiProperty() @Expose() attemptNumber!: number;
  @ApiProperty() @Expose() submittedAt!: Date;
  @ApiProperty() @Expose() questionCount!: number;
  @ApiProperty() @Expose() correctCount!: number;
  @ApiProperty({ example: 85 }) @Expose() scorePercent!: number;
  @ApiProperty({ example: 80 }) @Expose() passMarkPercent!: number;
  @ApiProperty() @Expose() passed!: boolean;
  @ApiProperty({ description: 'The course is now (or was already) completed' })
  @Expose()
  courseCompleted!: boolean;
  @ApiProperty({
    type: [SuggestedLessonDto],
    description: 'Lessons to revise, from wrongly answered questions (S-QZ-08); empty when passed',
  })
  @ExposeNested(() => SuggestedLessonDto)
  suggestedLessons!: SuggestedLessonDto[];
}

export class ReviewOptionDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ nullable: true, type: String }) @Expose() optionText!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() imageUrl!: string | null;
  @ApiProperty() @Expose() isCorrect!: boolean;
  @ApiProperty() @Expose() isSelected!: boolean;
}

/** A question after submission: correct answer, own answer, explanation (S-QZ-10). */
export class ReviewQuestionDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() number!: number;
  @ApiProperty({ nullable: true, type: String }) @Expose() questionText!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() imageUrl!: string | null;
  @ApiProperty({ type: [ReviewOptionDto] })
  @ExposeNested(() => ReviewOptionDto)
  options!: ReviewOptionDto[];
  @ExposeNullableId() selectedOptionId!: bigint | null;
  @ApiProperty() @Expose() isCorrect!: boolean;
  @ApiProperty({ nullable: true, type: String }) @Expose() explanation!: string | null;
  @ApiProperty({ type: SuggestedLessonDto, nullable: true })
  @ExposeNested(() => SuggestedLessonDto)
  reviewLesson!: SuggestedLessonDto | null;
}

export class AttemptReviewDto {
  @ApiProperty({ type: AttemptResultDto })
  @ExposeNested(() => AttemptResultDto)
  result!: AttemptResultDto;
  @ApiProperty({ type: [ReviewQuestionDto] })
  @ExposeNested(() => ReviewQuestionDto)
  questions!: ReviewQuestionDto[];
}

/** One row of the attempt history (S-QZ-11). */
export class AttemptHistoryItemDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() attemptNumber!: number;
  @ApiProperty() @Expose() startedAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) @Expose() submittedAt!: Date | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() scorePercent!: number | null;
  @ApiProperty({ nullable: true, type: Boolean }) @Expose() passed!: boolean | null;
  @ApiProperty() @Expose() isOpen!: boolean;
}

/** Tutor preview: the quiz exactly as a student sees it (T-QZ-06). */
export class QuizPreviewDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() instructions!: string | null;
  @ApiProperty() @Expose() passMarkPercent!: number;
  @ApiProperty({ nullable: true, type: Number }) @Expose() timeLimitSeconds!: number | null;
  @ApiProperty({ type: [StudentQuizQuestionDto] })
  @ExposeNested(() => StudentQuizQuestionDto)
  questions!: StudentQuizQuestionDto[];
}
