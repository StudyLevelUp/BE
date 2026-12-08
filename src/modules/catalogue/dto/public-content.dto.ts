import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { SocialPlatform } from '../../../generated/prisma/enums';
import { SubjectDto } from '../../subjects/dto/reference.dto';
import { CourseCardDto } from './course-card.dto';
import { PublicQualificationDto } from './course-detail.dto';

/** "Coming soon" course or subject (S-CAT-05). */
export class ComingSoonItemDto {
  @ApiProperty() @Expose() id!: number;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() description!: string | null;
  @ApiProperty({ nullable: true, type: String, example: '2027-03-01', description: 'YYYY-MM-DD' })
  @Expose()
  expectedLaunch!: string | null;
  @ApiProperty({ type: SubjectDto, nullable: true })
  @ExposeNested(() => SubjectDto)
  subject!: SubjectDto | null;
}

export const QUOTE_PLACEMENTS = ['home', 'empty_state'] as const;
export type QuotePlacementParam = (typeof QUOTE_PLACEMENTS)[number];

export class QuoteQueryDto {
  @ApiPropertyOptional({ enum: QUOTE_PLACEMENTS, default: 'home' })
  @IsOptional()
  @IsIn(QUOTE_PLACEMENTS)
  placement: QuotePlacementParam = 'home';
}

/** Motivational quote or image (S-CAT-06). */
export class QuoteDto {
  @ApiProperty() @Expose() id!: number;
  @ApiProperty({ nullable: true, type: String }) @Expose() quoteText!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() attribution!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Signed URL' })
  @Expose()
  imageUrl!: string | null;
}

export class ReviewListQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 5, description: 'Only reviews with this rating' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;
}

export class PublicReviewReplyDto {
  @ApiProperty() @Expose() body!: string;
  @ApiProperty() @Expose() createdAt!: Date;
}

/** A course review as everyone sees it (S-CRS-05). */
export class PublicReviewDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ minimum: 1, maximum: 5 }) @Expose() rating!: number;
  @ApiProperty({ nullable: true, type: String }) @Expose() comment!: string | null;
  @ApiProperty({
    example: 'Kasun P.',
    description: 'First name and initial only: many students are minors',
  })
  @Expose()
  reviewerName!: string;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty() @Expose() isEdited!: boolean;
  @ApiProperty({
    type: PublicReviewReplyDto,
    nullable: true,
    description: "Tutor's reply (T-INS-07)",
  })
  @ExposeNested(() => PublicReviewReplyDto)
  reply!: PublicReviewReplyDto | null;
}

export class SocialLinkDto {
  @ApiProperty({ enum: SocialPlatform }) @Expose() platform!: SocialPlatform;
  @ApiProperty() @Expose() url!: string;
}

export class AchievementDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() description!: string | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() achievedYear!: number | null;
}

/** Public tutor profile (T-PRO-04). Contact details and documents are never included. */
export class TutorPublicProfileDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() displayName!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() bio!: string | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() teachingExperienceYears!: number | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() teachingExperience!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() photoUrl!: string | null;
  @ApiProperty() @Expose() isVerified!: boolean;
  @ApiProperty({ type: [SubjectDto] }) @ExposeNested(() => SubjectDto) subjects!: SubjectDto[];
  @ApiProperty({ type: [SocialLinkDto] })
  @ExposeNested(() => SocialLinkDto)
  socialLinks!: SocialLinkDto[];
  @ApiProperty({ type: [PublicQualificationDto] })
  @ExposeNested(() => PublicQualificationDto)
  qualifications!: PublicQualificationDto[];
  @ApiProperty({ type: [AchievementDto] })
  @ExposeNested(() => AchievementDto)
  achievements!: AchievementDto[];
  @ApiProperty({ type: [CourseCardDto] })
  @ExposeNested(() => CourseCardDto)
  courses!: CourseCardDto[];
}
