import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { MediumType } from '../../../generated/prisma/enums';
import { SubjectDto } from '../../subjects/dto/reference.dto';

export enum CourseSort {
  Newest = 'newest',
  HighestRated = 'rating',
}

/** `GET /public/courses` (S-CAT-01..04). */
export class CatalogueQueryDto extends PageQueryDto {
  @ApiPropertyOptional({
    description:
      'Search in Sinhala, English or both: every word must be found in the course (title, descriptions, subject, tutor, exam year, medium or outline). Sinhala joiners and case are ignored; short subject names such as "maths" match.',
    example: 'චලිතය',
  })
  @IsOptional()
  @IsSafeText(1, 100)
  q?: string;

  @ApiPropertyOptional({ description: 'Filter by subject (S-CAT-02)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(32_767)
  subjectId?: number;

  @ApiPropertyOptional({ description: 'Filter by A/L exam year', example: 2027 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  examYear?: number;

  @ApiPropertyOptional({ enum: MediumType, description: 'Filter by teaching medium' })
  @IsOptional()
  @IsEnum(MediumType)
  medium?: MediumType;

  @ApiPropertyOptional({ enum: CourseSort, default: CourseSort.Newest, description: 'S-CAT-04' })
  @IsOptional()
  @IsEnum(CourseSort)
  sort: CourseSort = CourseSort.Newest;
}

/** The tutor shown on a course card. */
export class TutorRefDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ example: 'Saman Sir' }) @Expose() displayName!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() photoUrl!: string | null;
}

/** Course card in lists (S-CAT-01). */
export class CourseCardDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ example: 'mechanics-2027' }) @Expose() slug!: string;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() shortDescription!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Signed URL' })
  @Expose()
  thumbnailUrl!: string | null;
  @ApiProperty({ enum: MediumType }) @Expose() medium!: MediumType;
  @ApiProperty({ nullable: true, type: Number, example: 2027 })
  @Expose()
  targetExamYear!: number | null;
  @ApiProperty({ nullable: true, type: Date }) @Expose() publishedAt!: Date | null;
  @ApiProperty({ type: SubjectDto }) @ExposeNested(() => SubjectDto) subject!: SubjectDto;
  @ApiProperty({ type: TutorRefDto }) @ExposeNested(() => TutorRefDto) tutor!: TutorRefDto;
  @ApiProperty({ example: 4.6, description: '0 when there are no ratings' })
  @Expose()
  averageRating!: number;
  @ApiProperty({ example: 25 }) @Expose() ratingCount!: number;
  @ApiProperty({ example: 42, description: 'Lessons students can open' })
  @Expose()
  lessonCount!: number;
  @ApiProperty({ example: 36_000 }) @Expose() totalDurationSeconds!: number;
}
