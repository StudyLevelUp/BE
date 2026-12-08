import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { SerializationGroup } from '../../../common/serialization/serialization';
import { IsPersonName, IsSafeText, TrimText } from '../../../common/validation/validators';
import { SocialPlatform, TutorApprovalStatus } from '../../../generated/prisma/enums';
import { SocialLinkDto } from '../../catalogue/dto/public-content.dto';
import { SubjectDto } from '../../subjects/dto/reference.dto';

export class SocialLinkInputDto {
  @ApiProperty({ enum: SocialPlatform }) @IsEnum(SocialPlatform) platform!: SocialPlatform;

  @ApiProperty({ example: 'https://www.youtube.com/@samansir', maxLength: 500 })
  @TrimText()
  @MaxLength(500)
  @Matches(/^https?:\/\/[^\s/$.?#][^\s]*$/i, {
    message: 'Enter a full link starting with https://',
  })
  url!: string;
}

/** T-PRO-01..03, T-PRO-05: send only what changes; `null` clears an optional field. */
export class UpdateTutorProfileDto {
  @ApiPropertyOptional({ example: 'සමන් කුමාර' }) @IsOptional() @IsPersonName(120) fullName?: string;

  @ApiPropertyOptional({ example: 'සමන් සර්', description: 'Name shown to students' })
  @IsOptional()
  @IsSafeText(2, 80)
  displayName?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 1500 })
  @IsOptional()
  @IsSafeText(1, 1500)
  bio?: string | null;

  @ApiPropertyOptional({ nullable: true, minimum: 0, maximum: 70 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(70)
  teachingExperienceYears?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 3000,
    description: 'Schools, institutes, results',
  })
  @IsOptional()
  @IsSafeText(1, 3000)
  teachingExperience?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Public contact e-mail for students; not the login e-mail',
  })
  @IsOptional()
  @TrimText()
  @IsEmail({}, { message: 'Enter a valid e-mail address.' })
  @MaxLength(254)
  contactEmail?: string | null;

  @ApiPropertyOptional({ type: [Number], description: 'Subjects taught; replaces the list' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  subjectIds?: number[];

  @ApiPropertyOptional({
    type: [SocialLinkInputDto],
    description: 'One per platform; replaces the list',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => SocialLinkInputDto)
  socialLinks?: SocialLinkInputDto[];
}

/** The signed-in tutor's own profile. */
export class TutorProfileDto {
  @ExposeId() id!: bigint;

  @ApiProperty({ description: 'Login e-mail (owner only)' })
  @Expose({ groups: [SerializationGroup.Owner] })
  email!: string;

  @ApiProperty() @Expose() fullName!: string;
  @ApiProperty() @Expose() displayName!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() bio!: string | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() teachingExperienceYears!: number | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() teachingExperience!: string | null;

  @ApiProperty({ nullable: true, type: String, description: 'Owner only' })
  @Expose({ groups: [SerializationGroup.Owner] })
  contactEmail!: string | null;

  @ApiProperty({ nullable: true, type: String }) @Expose() photoUrl!: string | null;
  @ApiProperty({ enum: TutorApprovalStatus, description: 'T-AUTH-06' })
  @Expose()
  approvalStatus!: TutorApprovalStatus;
  @ApiProperty({ nullable: true, type: Date }) @Expose() approvedAt!: Date | null;
  @ApiProperty({ type: [SubjectDto] }) @ExposeNested(() => SubjectDto) subjects!: SubjectDto[];
  @ApiProperty({ type: [SocialLinkDto] })
  @ExposeNested(() => SocialLinkDto)
  socialLinks!: SocialLinkDto[];
  @ApiProperty() @Expose() updatedAt!: Date;
}
