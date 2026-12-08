import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { ExposeId, ExposeNullableId } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { ReportCategory, ReportStatus } from '../../../generated/prisma/enums';

const ID_PATTERN = /^[1-9][0-9]{0,18}$/;

/**
 * S-RAT-05: report a problem on exactly one of a lesson, a quiz question or a
 * past-paper question the student can open.
 */
export class CreateProblemReportDto {
  @ApiPropertyOptional({ example: '42' })
  @IsOptional()
  @Matches(ID_PATTERN)
  lessonId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(ID_PATTERN)
  quizQuestionId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(ID_PATTERN)
  pastPaperQuestionId?: string;

  @ApiProperty({ enum: ReportCategory }) @IsEnum(ReportCategory) category!: ReportCategory;

  @ApiProperty({
    minLength: 5,
    maxLength: 2000,
    example: 'The answer marked correct for Q3 looks wrong.',
  })
  @IsSafeText(5, 2000)
  description!: string;
}

export class ProblemReportDto {
  @ExposeId() id!: bigint;
  @ExposeNullableId() lessonId!: bigint | null;
  @ExposeNullableId() quizQuestionId!: bigint | null;
  @ExposeNullableId() pastPaperQuestionId!: bigint | null;
  @ApiProperty({ enum: ReportCategory }) @Expose() category!: ReportCategory;
  @ApiProperty() @Expose() description!: string;
  @ApiProperty({ enum: ReportStatus }) @Expose() status!: ReportStatus;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) @Expose() resolvedAt!: Date | null;
}

/** S-RAT-06 / pilot feedback from either app. */
export class CreateFeedbackDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 5, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number | null;

  @ApiProperty({ minLength: 2, maxLength: 4000 })
  @IsSafeText(2, 4000)
  message!: string;

  @ApiPropertyOptional({
    maxLength: 200,
    example: 'player/lesson',
    description: 'Screen it was sent from',
  })
  @IsOptional()
  @IsSafeText(1, 200)
  pageContext?: string | null;
}

export class FeedbackReceiptDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() createdAt!: Date;
}
