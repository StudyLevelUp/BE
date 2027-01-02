import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { MAX_OPTIONS, MIN_OPTIONS } from '../../quizzes/quiz-rules';

const ID_PATTERN = /^[1-9][0-9]{0,18}$/;
/** Longest video we accept a question for: 24 hours. */
const MAX_SECONDS = 86_400;
const QUESTION_MAX = 1000;
const OPTION_MAX = 300;
const EXPLANATION_MAX = 1000;

export class VideoQuestionOptionInputDto {
  @ApiPropertyOptional({
    description: 'Id of an existing answer: keep it, so answers students already gave stay',
  })
  @IsOptional()
  @Matches(ID_PATTERN)
  id?: string;

  @ApiProperty({ maxLength: OPTION_MAX, example: '5 m/s²' })
  @IsSafeText(1, OPTION_MAX)
  optionText!: string;

  @ApiProperty() @IsBoolean() isCorrect!: boolean;
}

/** The whole question: creating and editing send the same fields. */
export class VideoQuestionInputDto {
  @ApiProperty({
    example: 400,
    description: 'The video stops here (seconds from the start); less than its length',
  })
  @IsInt()
  @Min(1)
  @Max(MAX_SECONDS)
  startSeconds!: number;

  @ApiProperty({ maxLength: QUESTION_MAX }) @IsSafeText(1, QUESTION_MAX) questionText!: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    maxLength: EXPLANATION_MAX,
    description: 'Why the right answer is right; shown after answering',
  })
  @IsOptional()
  @IsSafeText(1, EXPLANATION_MAX)
  explanation?: string | null;

  @ApiProperty({
    type: [VideoQuestionOptionInputDto],
    minItems: MIN_OPTIONS,
    maxItems: MAX_OPTIONS,
    description: 'All answers, in order; exactly one is correct',
  })
  @IsArray()
  @ArrayMinSize(MIN_OPTIONS)
  @ArrayMaxSize(MAX_OPTIONS)
  @ValidateNested({ each: true })
  @Type(() => VideoQuestionOptionInputDto)
  options!: VideoQuestionOptionInputDto[];
}

export class TutorVideoQuestionOptionDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() optionText!: string;
  @ApiProperty() @Expose() isCorrect!: boolean;
}

/** A question inside the video as the tutor and the team see it. */
export class TutorVideoQuestionDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() startSeconds!: number;
  @ApiProperty() @Expose() questionText!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() explanation!: string | null;
  @ApiProperty({ type: [TutorVideoQuestionOptionDto] })
  @ExposeNested(() => TutorVideoQuestionOptionDto)
  options!: TutorVideoQuestionOptionDto[];
  @ApiProperty({
    description:
      'The time was set for another video. Students do not see the question until it is checked.',
  })
  @Expose()
  needsTimeCheck!: boolean;
  @ApiProperty({ description: 'Students who answered' }) @Expose() answerCount!: number;
  @ApiProperty({ description: 'Students who answered correctly' }) @Expose() correctCount!: number;
}

/** All questions of a lesson's video, in time order. */
export class LessonVideoQuestionsDto {
  @ExposeId() lessonId!: bigint;
  @ApiProperty({ type: [TutorVideoQuestionDto] })
  @ExposeNested(() => TutorVideoQuestionDto)
  questions!: TutorVideoQuestionDto[];
}

export class AnswerVideoQuestionDto {
  @ApiProperty({ type: String, description: 'The chosen answer' })
  @Matches(ID_PATTERN)
  optionId!: string;
}

/** Shown after answering; the right answer is not sent before. */
export class VideoQuestionResultDto {
  @ExposeId() questionId!: bigint;
  @ExposeId() selectedOptionId!: bigint;
  @ExposeId() correctOptionId!: bigint;
  @ApiProperty() @Expose() isCorrect!: boolean;
  @ApiProperty({ nullable: true, type: String }) @Expose() explanation!: string | null;
}

export class StudentVideoQuestionOptionDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() optionText!: string;
}

/** A question inside the lesson video for a student. */
export class StudentVideoQuestionDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ description: 'The video stops here' }) @Expose() startSeconds!: number;
  @ApiProperty() @Expose() questionText!: string;
  @ApiProperty({ type: [StudentVideoQuestionOptionDto] })
  @ExposeNested(() => StudentVideoQuestionOptionDto)
  options!: StudentVideoQuestionOptionDto[];
  @ApiProperty({
    type: VideoQuestionResultDto,
    nullable: true,
    description: "The student's answer; null until answered",
  })
  @ExposeNested(() => VideoQuestionResultDto)
  result!: VideoQuestionResultDto | null;
}
