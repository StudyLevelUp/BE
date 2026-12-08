import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { PublicReviewReplyDto } from '../../catalogue/dto/public-content.dto';

/** S-RAT-01/02: 1-5 stars and an optional comment. */
export class CreateReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5, example: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsSafeText(1, 2000)
  comment?: string | null;
}

/** S-RAT-03: send only what changes; `comment: null` removes the comment. */
export class UpdateReviewDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @IsOptional()
  @IsSafeText(1, 2000)
  comment?: string | null;
}

export class MyReviewDto {
  @ExposeId() id!: bigint;
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() rating!: number;
  @ApiProperty({ nullable: true, type: String }) @Expose() comment!: string | null;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty() @Expose() updatedAt!: Date;
  @ApiProperty({ description: 'Hidden by moderation; not shown publicly or counted' })
  @Expose()
  isHidden!: boolean;
  @ApiProperty({ type: PublicReviewReplyDto, nullable: true })
  @ExposeNested(() => PublicReviewReplyDto)
  reply!: PublicReviewReplyDto | null;
}

/** What the course screen needs to show "Rate this course" or my review. */
export class MyReviewStateDto {
  @ApiProperty({ description: 'May write a review now' }) @Expose() canReview!: boolean;
  @ApiProperty({ nullable: true, type: String, description: 'Why not, when canReview is false' })
  @Expose()
  reason!: string | null;
  @ApiProperty({ type: MyReviewDto, nullable: true })
  @ExposeNested(() => MyReviewDto)
  review!: MyReviewDto | null;
}
