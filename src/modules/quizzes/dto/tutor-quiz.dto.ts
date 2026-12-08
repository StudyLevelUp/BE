import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { ExposeId, ExposeNested, ExposeNullableId } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { QuizStatus } from '../../../generated/prisma/enums';
import { MAX_OPTIONS, MIN_OPTIONS } from '../quiz-rules';
import { SuggestedLessonDto } from './student-quiz.dto';

const ID_PATTERN = /^[1-9][0-9]{0,18}$/;
export const QUESTION_TEXT_MAX = 5000;
export const OPTION_TEXT_MAX = 1000;
export const EXPLANATION_MAX = 5000;

/** T-QZ-01/02, T-QZ-09, T-QZ-10, S-QZ-13. */
export class CreateQuizDto {
  @ApiProperty({ example: 'Unit 1 end-of-series quiz', maxLength: 200 })
  @IsSafeText(2, 200)
  title!: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsSafeText(1, 2000)
  instructions?: string | null;

  @ApiPropertyOptional({ example: 80, description: 'Default from QUIZ_DEFAULT_PASS_MARK' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(100)
  passMarkPercent?: number;

  @ApiPropertyOptional({
    default: false,
    description: 'Must be passed to complete the course. Course-level quizzes only.',
  })
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() shuffleQuestions?: boolean;
  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() shuffleOptions?: boolean;

  @ApiPropertyOptional({ nullable: true, minimum: 60, maximum: 14_400, description: 'S-QZ-13' })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(14_400)
  timeLimitSeconds?: number | null;
}

/** Send only what changes; `null` clears instructions or the time limit. */
export class UpdateQuizDto {
  @ApiPropertyOptional() @IsOptional() @IsSafeText(2, 200) title?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsSafeText(1, 2000) instructions?:
    string | null;
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(100)
  passMarkPercent?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() shuffleQuestions?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() shuffleOptions?: boolean;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(14_400)
  timeLimitSeconds?: number | null;
}

export class QuizOptionInputDto {
  @ApiPropertyOptional({
    description: 'Existing option id (keep it when only fixing text of an answered question)',
  })
  @IsOptional()
  @Matches(ID_PATTERN)
  id?: string;

  @ApiProperty({ maxLength: OPTION_TEXT_MAX, example: '$v = u + at$' })
  @IsSafeText(1, OPTION_TEXT_MAX)
  optionText!: string;

  @ApiProperty() @IsBoolean() isCorrect!: boolean;
}

/** An MCQ with 2-5 options and exactly one correct (T-QZ-03, T-QZ-04, T-QZ-08). */
export class QuizQuestionInputDto {
  @ApiProperty({ maxLength: QUESTION_TEXT_MAX, description: 'Text with optional LaTeX' })
  @IsSafeText(1, QUESTION_TEXT_MAX)
  questionText!: string;

  @ApiPropertyOptional({ nullable: true, maxLength: EXPLANATION_MAX })
  @IsOptional()
  @IsSafeText(1, EXPLANATION_MAX)
  explanation?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Lesson to revise when answered wrongly' })
  @IsOptional()
  @Matches(ID_PATTERN)
  reviewLessonId?: string | null;

  @ApiProperty({ type: [QuizOptionInputDto], minItems: MIN_OPTIONS, maxItems: MAX_OPTIONS })
  @IsArray()
  @ArrayMinSize(MIN_OPTIONS)
  @ArrayMaxSize(MAX_OPTIONS)
  @ValidateNested({ each: true })
  @Type(() => QuizOptionInputDto)
  options!: QuizOptionInputDto[];
}

/** Send only what changes; `options`, when sent, is the complete new list. */
export class UpdateQuizQuestionDto {
  @ApiPropertyOptional() @IsOptional() @IsSafeText(1, QUESTION_TEXT_MAX) questionText?: string;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsSafeText(1, EXPLANATION_MAX)
  explanation?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Matches(ID_PATTERN) reviewLessonId?:
    string | null;
  @ApiPropertyOptional({ type: [QuizOptionInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(MIN_OPTIONS)
  @ArrayMaxSize(MAX_OPTIONS)
  @ValidateNested({ each: true })
  @Type(() => QuizOptionInputDto)
  options?: QuizOptionInputDto[];
}

export class TutorQuizOptionDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() position!: number;
  @ApiProperty({ nullable: true, type: String }) @Expose() optionText!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() imageUrl!: string | null;
  @ApiProperty() @Expose() isCorrect!: boolean;
}

/** A question in the builder: the tutor sees the correct answer. */
export class TutorQuizQuestionDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() position!: number;
  @ApiProperty({ nullable: true, type: String }) @Expose() questionText!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() imageUrl!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() explanation!: string | null;
  @ApiProperty({ type: SuggestedLessonDto, nullable: true })
  @ExposeNested(() => SuggestedLessonDto)
  reviewLesson!: SuggestedLessonDto | null;
  @ApiProperty({ type: [TutorQuizOptionDto] })
  @ExposeNested(() => TutorQuizOptionDto)
  options!: TutorQuizOptionDto[];
  @ApiProperty({
    description: 'Times students answered it. When > 0, options can no longer be restructured.',
  })
  @Expose()
  answerCount!: number;
}

export class TutorQuizSummaryDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ExposeNullableId() courseId!: bigint | null;
  @ExposeNullableId('Set for practice quizzes on a lesson (T-QZ-10)') lessonId!: bigint | null;
  @ApiProperty({ enum: QuizStatus }) @Expose() status!: QuizStatus;
  @ApiProperty() @Expose() isRequired!: boolean;
  @ApiProperty() @Expose() passMarkPercent!: number;
  @ApiProperty() @Expose() questionCount!: number;
  @ApiProperty() @Expose() attemptCount!: number;
  @ApiProperty() @Expose() updatedAt!: Date;
}

export class TutorQuizDto extends TutorQuizSummaryDto {
  @ApiProperty({ nullable: true, type: String }) @Expose() instructions!: string | null;
  @ApiProperty() @Expose() shuffleQuestions!: boolean;
  @ApiProperty() @Expose() shuffleOptions!: boolean;
  @ApiProperty({ nullable: true, type: Number }) @Expose() timeLimitSeconds!: number | null;
  @ApiProperty({ type: [TutorQuizQuestionDto] })
  @ExposeNested(() => TutorQuizQuestionDto)
  questions!: TutorQuizQuestionDto[];
}

/** CSV import result (T-QZ-05). */
export class QuizImportResultDto {
  @ApiProperty() @Expose() importedCount!: number;
  @ApiProperty({ type: TutorQuizDto }) @ExposeNested(() => TutorQuizDto) quiz!: TutorQuizDto;
}
