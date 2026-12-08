import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { ExposeNested } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { AlStream } from '../../../generated/prisma/enums';

/** An A/L subject (also embedded in course cards). */
export class SubjectDto {
  @ApiProperty({ example: 1 }) @Expose() id!: number;
  @ApiProperty({ example: 'PHY' }) @Expose() code!: string;
  @ApiProperty({ example: 'භෞතික විද්‍යාව' }) @Expose() nameSi!: string;
  @ApiProperty({ example: 'Physics' }) @Expose() nameEn!: string;
  @ApiProperty({ enum: AlStream }) @Expose() stream!: AlStream;
}

/**
 * A national-syllabus label on a unit, subunit, chapter or question
 * (S-PLY-03). `code` is the subunit code, or the unit number for units.
 */
export class SyllabusLabelDto {
  @ApiProperty() @Expose() id!: number;
  @ApiProperty({ example: '3.2' }) @Expose() code!: string;
  @ApiProperty() @Expose() titleSi!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() titleEn!: string | null;
}

export class SyllabusSubunitDto {
  @ApiProperty() @Expose() id!: number;
  @ApiProperty({ example: '3.2' }) @Expose() code!: string;
  @ApiProperty() @Expose() titleSi!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() titleEn!: string | null;
}

export class SyllabusUnitDto {
  @ApiProperty() @Expose() id!: number;
  @ApiProperty({ example: 3 }) @Expose() unitNumber!: number;
  @ApiProperty() @Expose() titleSi!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() titleEn!: string | null;
  @ApiProperty({ type: [SyllabusSubunitDto] })
  @ExposeNested(() => SyllabusSubunitDto)
  subunits!: SyllabusSubunitDto[];
}

export class DistrictDto {
  @ApiProperty({ example: 1 }) @Expose() id!: number;
  @ApiProperty({ example: 'Colombo' }) @Expose() nameEn!: string;
  @ApiProperty({ example: 'කොළඹ' }) @Expose() nameSi!: string;
}

export class SchoolDto {
  @ApiProperty() @Expose() id!: number;
  @ApiProperty({ example: 'Ananda College' }) @Expose() name!: string;
  @ApiProperty() @Expose() districtId!: number;
}

/** `GET /public/schools?districtId=1&q=ana` (registration and profile pickers). */
export class SchoolSearchQueryDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(32_767)
  districtId!: number;

  @ApiPropertyOptional({ description: 'Part of the school name (2+ characters)' })
  @IsOptional()
  @IsSafeText(2, 100)
  q?: string;
}
