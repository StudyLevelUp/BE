import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min, ValidateIf } from 'class-validator';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { PpqDisplayMode } from '../../../generated/prisma/enums';
import { SyllabusLabelDto } from '../../subjects/dto/reference.dto';

/** First A/L paper year we accept (matches the database check). */
export const FIRST_PAPER_YEAR = 1980;
/** Highest question number on an A/L paper we accept. */
export const MAX_QUESTION_NUMBER = 100;

const ID_PATTERN = /^[1-9][0-9]{0,18}$/;

/**
 * T-PPQ-02, T-PPQ-03. Sent as JSON, or as multipart/form-data with an
 * optional `file` image (numbers then arrive as text and are converted).
 * A question needs text, an image or both.
 */
export class CreatePastPaperQuestionDto {
  @ApiProperty({ example: 2019, description: `${FIRST_PAPER_YEAR} to the current year` })
  @Type(() => Number)
  @IsInt()
  @Min(FIRST_PAPER_YEAR)
  @Max(2100)
  paperYear!: number;

  @ApiProperty({ example: 4 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_QUESTION_NUMBER)
  questionNumber!: number;

  @ApiPropertyOptional({ maxLength: 10_000 })
  @IsOptional()
  @IsSafeText(1, 10_000)
  questionText?: string;

  @ApiPropertyOptional({ description: 'Syllabus subunit of the course subject' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  syllabusSubunitId?: number;

  @ApiPropertyOptional({ example: '31', description: 'Chapter of this lesson’s video (T-PPQ-03)' })
  @IsOptional()
  @Matches(ID_PATTERN)
  chapterId?: string;
}

/** JSON. Null clears an optional field; text and image cannot both be cleared. */
export class UpdatePastPaperQuestionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(FIRST_PAPER_YEAR)
  @Max(2100)
  paperYear?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_QUESTION_NUMBER)
  questionNumber?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 10_000 })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsSafeText(1, 10_000)
  questionText?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsInt()
  @Min(1)
  syllabusSubunitId?: number | null;

  @ApiPropertyOptional({ nullable: true, example: '31' })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @Matches(ID_PATTERN)
  chapterId?: string | null;
}

export class LinkedChapterDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() startSeconds!: number;
  @ApiProperty() @Expose() title!: string;
}

export class TutorPastPaperQuestionDto {
  @ExposeId() id!: bigint;
  @ExposeId() lessonId!: bigint;
  @ApiProperty() @Expose() position!: number;
  @ApiProperty() @Expose() paperYear!: number;
  @ApiProperty() @Expose() questionNumber!: number;
  @ApiProperty({ nullable: true, type: String }) @Expose() questionText!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Short-lived link' })
  @Expose()
  imageUrl!: string | null;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusSubunit!: SyllabusLabelDto | null;
  @ApiProperty({ type: LinkedChapterDto, nullable: true })
  @ExposeNested(() => LinkedChapterDto)
  chapter!: LinkedChapterDto | null;
}

/** A lesson's past-paper questions in display order (T-PPQ-01..04). */
export class LessonPastPaperQuestionsDto {
  @ExposeId() lessonId!: bigint;
  @ApiProperty({ enum: PpqDisplayMode, description: 'Lesson setting, else the course setting' })
  @Expose()
  displayMode!: PpqDisplayMode;
  @ApiProperty({ type: [TutorPastPaperQuestionDto] })
  @ExposeNested(() => TutorPastPaperQuestionDto)
  questions!: TutorPastPaperQuestionDto[];
}
