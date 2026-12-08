import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional } from 'class-validator';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { QualificationType, VerificationStatus } from '../../../generated/prisma/enums';

/** T-QUA-01..04, T-QUA-08. */
export class CreateQualificationDto {
  @ApiProperty({ enum: QualificationType })
  @IsEnum(QualificationType)
  qualificationType!: QualificationType;

  @ApiProperty({ example: 'BSc (Hons) in Physics', maxLength: 200 })
  @IsSafeText(2, 200)
  title!: string;

  @ApiProperty({ example: 'University of Colombo', maxLength: 200 })
  @IsSafeText(2, 200)
  institution!: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 200 })
  @IsOptional()
  @IsSafeText(1, 200)
  fieldOfStudy?: string | null;

  @ApiProperty({ example: 2012 }) @IsInt() startYear!: number;

  @ApiPropertyOptional({
    nullable: true,
    example: 2016,
    description: 'Empty while currently studying',
  })
  @IsOptional()
  @IsInt()
  endYear?: number | null;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean() isCurrentlyStudying?: boolean;

  @ApiPropertyOptional({ nullable: true, maxLength: 1000 })
  @IsOptional()
  @IsSafeText(1, 1000)
  description?: string | null;
}

/** Send only what changes. Editing a verified qualification sends it back for verification. */
export class UpdateQualificationDto {
  @ApiPropertyOptional({ enum: QualificationType })
  @IsOptional()
  @IsEnum(QualificationType)
  qualificationType?: QualificationType;
  @ApiPropertyOptional() @IsOptional() @IsSafeText(2, 200) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsSafeText(2, 200) institution?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsSafeText(1, 200) fieldOfStudy?:
    string | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() startYear?: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() endYear?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isCurrentlyStudying?: boolean;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsSafeText(1, 1000) description?:
    string | null;
}

/** A supporting document: private, visible to its tutor and the team only (T-QUA-06). */
export class QualificationDocumentDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() fileName!: string;
  @ApiProperty() @Expose() mimeType!: string;
  @ApiProperty() @Expose() sizeBytes!: number;
  @ApiProperty() @Expose() uploadedAt!: Date;
  @ApiProperty({ description: 'Short-lived download link' }) @Expose() downloadUrl!: string;
}

export class QualificationDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ enum: QualificationType }) @Expose() qualificationType!: QualificationType;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() institution!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() fieldOfStudy!: string | null;
  @ApiProperty() @Expose() startYear!: number;
  @ApiProperty({ nullable: true, type: Number }) @Expose() endYear!: number | null;
  @ApiProperty() @Expose() isCurrentlyStudying!: boolean;
  @ApiProperty({ nullable: true, type: String }) @Expose() description!: string | null;
  @ApiProperty({ description: '1-based display order (T-QUA-05)' }) @Expose() position!: number;
  @ApiProperty({ enum: VerificationStatus, description: 'Verified badge when VERIFIED (T-QUA-07)' })
  @Expose()
  verificationStatus!: VerificationStatus;
  @ApiProperty({ nullable: true, type: Date }) @Expose() verifiedAt!: Date | null;
  @ApiProperty({ type: [QualificationDocumentDto] })
  @ExposeNested(() => QualificationDocumentDto)
  documents!: QualificationDocumentDto[];
}

/** T-QUA-09. */
export class SaveAchievementDto {
  @ApiProperty({ example: 'Island 3rd in A/L Physics (students), 2023', maxLength: 200 })
  @IsSafeText(2, 200)
  title!: string;

  @ApiPropertyOptional({ nullable: true, maxLength: 1000 })
  @IsOptional()
  @IsSafeText(1, 1000)
  description?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 2023 })
  @IsOptional()
  @IsInt()
  achievedYear?: number | null;
}

export class UpdateAchievementDto {
  @ApiPropertyOptional() @IsOptional() @IsSafeText(2, 200) title?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsSafeText(1, 1000) description?:
    string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() achievedYear?: number | null;
}

export class TutorAchievementDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() description!: string | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() achievedYear!: number | null;
  @ApiProperty() @Expose() position!: number;
}
