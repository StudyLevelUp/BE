import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { IsSafeText, IsSafeTextEach } from '../../../common/validation/validators';
import {
  AlStream,
  CourseStatus,
  MediumType,
  PpqDisplayMode,
  ReviewDecision,
} from '../../../generated/prisma/enums';
import { VideoStatusDto } from '../../media/dto/video.dto';
import { SubjectDto } from '../../subjects/dto/reference.dto';
import { MAX_COURSE_PRICE } from '../../pricing/pricing-math';
import type { ReadinessKey } from '../course-readiness';

export const MAX_LEARNING_OUTCOMES = 20;

/** T-CRS-01. */
export class CreateCourseDto {
  @ApiProperty({ example: 'යාන්ත්‍ර විද්‍යාව - 2027 Theory', maxLength: 150 })
  @IsSafeText(3, 150)
  title!: string;

  @ApiProperty({ example: 2 }) @IsInt() @Min(1) subjectId!: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 300 })
  @IsOptional()
  @IsSafeText(1, 300)
  shortDescription?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 10_000 })
  @IsOptional()
  @IsSafeText(1, 10_000)
  fullDescription?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 2027 })
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  targetExamYear?: number | null;

  @ApiPropertyOptional({ enum: AlStream, default: AlStream.PHYSICAL_SCIENCE })
  @IsOptional()
  @IsEnum(AlStream)
  targetStream?: AlStream;

  @ApiPropertyOptional({ enum: MediumType, default: MediumType.SINHALA })
  @IsOptional()
  @IsEnum(MediumType)
  medium?: MediumType;

  @ApiPropertyOptional({
    enum: PpqDisplayMode,
    default: PpqDisplayMode.BOTH,
    description: 'T-PPQ-01',
  })
  @IsOptional()
  @IsEnum(PpqDisplayMode)
  ppqDisplayMode?: PpqDisplayMode;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_LEARNING_OUTCOMES,
    description: 'In display order',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LEARNING_OUTCOMES)
  @IsSafeTextEach(2, 300)
  learningOutcomes?: string[];

  @ApiPropertyOptional({
    example: 2500,
    minimum: 0,
    maximum: MAX_COURSE_PRICE,
    description:
      'List price in LKR (0 = free). Change it later with PUT /tutor/courses/{id}/price.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(MAX_COURSE_PRICE)
  price?: number;
}

/**
 * T-CRS-02: send only what changes. Title, descriptions and learning
 * outcomes are text edits (allowed while published); subject, exam year,
 * stream, medium and past-paper display mode are structural.
 */
export class UpdateCourseDto {
  @ApiPropertyOptional() @IsOptional() @IsSafeText(3, 150) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) subjectId?: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsSafeText(1, 300) shortDescription?:
    string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsSafeText(1, 10_000) fullDescription?:
    string | null;
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  targetExamYear?: number | null;
  @ApiPropertyOptional({ enum: AlStream }) @IsOptional() @IsEnum(AlStream) targetStream?: AlStream;
  @ApiPropertyOptional({ enum: MediumType }) @IsOptional() @IsEnum(MediumType) medium?: MediumType;
  @ApiPropertyOptional({ enum: PpqDisplayMode })
  @IsOptional()
  @IsEnum(PpqDisplayMode)
  ppqDisplayMode?: PpqDisplayMode;
  @ApiPropertyOptional({ type: [String], description: 'Replaces the list' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LEARNING_OUTCOMES)
  @IsSafeTextEach(2, 300)
  learningOutcomes?: string[];
}

/** One row of "My courses" (T-CRS-06). */
export class TutorCourseSummaryDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() slug!: string;
  @ApiProperty({ enum: CourseStatus }) @Expose() status!: CourseStatus;
  @ApiProperty({ description: 'Unpublished with structural changes: needs a new review' })
  @Expose()
  requiresReview!: boolean;
  @ApiProperty({ type: SubjectDto }) @ExposeNested(() => SubjectDto) subject!: SubjectDto;
  @ApiProperty({ nullable: true, type: String }) @Expose() thumbnailUrl!: string | null;
  @ApiProperty({ description: 'Active enrolments' }) @Expose() enrolmentCount!: number;
  @ApiProperty() @Expose() averageRating!: number;
  @ApiProperty() @Expose() ratingCount!: number;
  @ApiProperty() @Expose() lessonCount!: number;
  @ApiProperty({ description: 'Current list price in LKR; 0 = free' }) @Expose() price!: number;
  @ApiProperty({ nullable: true, type: Date }) @Expose() publishedAt!: Date | null;
  @ApiProperty() @Expose() updatedAt!: Date;
}

export class CourseFileDto {
  @ApiProperty() @Expose() fileName!: string;
  @ApiProperty({ description: 'Short-lived download link' }) @Expose() downloadUrl!: string;
}

/** A submission and the team's decision (T-PUB-03, T-PUB-04). */
export class CourseSubmissionDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() submittedAt!: Date;
  @ApiProperty({ enum: ReviewDecision, nullable: true }) @Expose() decision!: ReviewDecision | null;
  @ApiProperty({ nullable: true, type: String, description: "The team's comment" })
  @Expose()
  reviewerComment!: string | null;
  @ApiProperty({ nullable: true, type: Date }) @Expose() decidedAt!: Date | null;
}

export class TutorCourseDto extends TutorCourseSummaryDto {
  @ApiProperty({ nullable: true, type: String }) @Expose() shortDescription!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() fullDescription!: string | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() targetExamYear!: number | null;
  @ApiProperty({ enum: AlStream }) @Expose() targetStream!: AlStream;
  @ApiProperty({ enum: MediumType }) @Expose() medium!: MediumType;
  @ApiProperty({ enum: PpqDisplayMode }) @Expose() ppqDisplayMode!: PpqDisplayMode;
  @ApiProperty({ type: [String] }) @Expose() learningOutcomes!: string[];
  @ApiProperty({ type: VideoStatusDto, nullable: true, description: 'T-CRS-05' })
  @ExposeNested(() => VideoStatusDto)
  previewVideo!: VideoStatusDto | null;
  @ApiProperty({
    type: CourseFileDto,
    nullable: true,
    description: 'Series question PDF (T-VID-08)',
  })
  @ExposeNested(() => CourseFileDto)
  questionDocument!: CourseFileDto | null;
  @ApiProperty({ type: CourseSubmissionDto, nullable: true })
  @ExposeNested(() => CourseSubmissionDto)
  latestSubmission!: CourseSubmissionDto | null;
  @ApiProperty({ description: 'Can be deleted (never published, T-CRS-03)' })
  @Expose()
  canDelete!: boolean;
}

export class ReadinessItemDto {
  @ApiProperty({
    enum: [
      'THUMBNAIL',
      'PREVIEW_VIDEO',
      'READY_VIDEO_LESSON',
      'REQUIRED_QUIZ',
      'QUALIFICATION',
      'TUTOR_APPROVED',
    ],
  })
  @Expose()
  key!: ReadinessKey;
  @ApiProperty() @Expose() passed!: boolean;
  @ApiProperty() @Expose() message!: string;
}

/** T-PUB-01. */
export class ReadinessDto {
  @ApiProperty({ description: 'All items pass: the course can be submitted' })
  @Expose()
  ready!: boolean;
  @ApiProperty({ type: [ReadinessItemDto] })
  @ExposeNested(() => ReadinessItemDto)
  items!: ReadinessItemDto[];
}
