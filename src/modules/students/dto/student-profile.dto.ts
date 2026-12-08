import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { SerializationGroup } from '../../../common/serialization/serialization';
import { IsPersonName, IsSafeText } from '../../../common/validation/validators';
import { AlStream, MediumType, UiLanguage } from '../../../generated/prisma/enums';
import { DistrictDto, SchoolDto } from '../../subjects/dto/reference.dto';

/** The signed-in student's own profile (S-PRO-01). */
export class StudentProfileDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ example: 'කසුන් පෙරේරා' }) @Expose() fullName!: string;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Owner only' })
  @Expose({ groups: [SerializationGroup.Owner] })
  email!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String, description: 'Owner only' })
  @Expose({ groups: [SerializationGroup.Owner] })
  phone!: string | null;

  @ApiProperty({ enum: UiLanguage, description: 'App language (S-PRO-04)' })
  @Expose()
  preferredLanguage!: UiLanguage;

  @ApiProperty({ type: SchoolDto, nullable: true })
  @ExposeNested(() => SchoolDto)
  school!: SchoolDto | null;

  @ApiProperty({ type: DistrictDto, nullable: true })
  @ExposeNested(() => DistrictDto)
  district!: DistrictDto | null;

  @ApiProperty({ nullable: true, type: Number, example: 2027 }) @Expose() alYear!: number | null;
  @ApiProperty({ enum: MediumType }) @Expose() medium!: MediumType;
  @ApiProperty({ enum: AlStream }) @Expose() stream!: AlStream;
  @ApiProperty({ nullable: true, type: String, description: 'Signed URL (S-PRO-03)' })
  @Expose()
  photoUrl!: string | null;
  @ApiProperty() @Expose() createdAt!: Date;
}

/**
 * S-PRO-02. Send only the fields to change; `null` clears an optional
 * field. Login email/mobile cannot be changed here (DESIGN A18).
 */
export class UpdateStudentProfileDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsPersonName(120)
  fullName?: string;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'School name; needs a district (sent now or already saved)',
  })
  @IsOptional()
  @IsSafeText(2, 200)
  schoolName?: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number, description: 'From GET /public/districts' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32_767)
  districtId?: number | null;

  @ApiPropertyOptional({ nullable: true, type: Number, minimum: 2020, maximum: 2100 })
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  alYear?: number | null;

  @ApiPropertyOptional({ enum: MediumType })
  @IsOptional()
  @IsEnum(MediumType)
  medium?: MediumType;

  @ApiPropertyOptional({ enum: AlStream })
  @IsOptional()
  @IsEnum(AlStream)
  stream?: AlStream;

  @ApiPropertyOptional({ enum: UiLanguage, description: 'S-PRO-04' })
  @IsOptional()
  @IsEnum(UiLanguage)
  preferredLanguage?: UiLanguage;
}
