import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { ExposeNested } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { ContentPlacement } from '../../../generated/prisma/enums';
import { SubjectDto } from '../../subjects/dto/reference.dto';

/** `YYYY-MM-DD` with a real month and day range; the service checks the day exists. */
const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Present only to change the value; `null` is refused (the column is required). */
const Required = () => ValidateIf((_object: object, value: unknown) => value !== undefined);

// ---------------------------------------------------------------------------
// Coming soon (S-CAT-05)
// ---------------------------------------------------------------------------

/** A "coming soon" item as the team manages it, hidden ones included. */
export class BackofficeComingSoonDto {
  @ApiProperty() @Expose() id!: number;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() description!: string | null;
  @ApiProperty({ nullable: true, type: String, example: '2027-02-01', description: 'YYYY-MM-DD' })
  @Expose()
  expectedLaunch!: string | null;
  @ApiProperty({ type: SubjectDto, nullable: true })
  @ExposeNested(() => SubjectDto)
  subject!: SubjectDto | null;
  @ApiProperty({ description: 'Shown to students when true' }) @Expose() isActive!: boolean;
}

export class CreateComingSoonDto {
  @ApiProperty({ maxLength: 150, example: 'කාබනික රසායනය - 2027 A/L' })
  @IsSafeText(2, 150)
  title!: string;

  @ApiPropertyOptional({ maxLength: 500, nullable: true, type: String })
  @IsOptional()
  @IsSafeText(1, 500)
  description?: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number, description: 'An active subject' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32_767)
  subjectId?: number | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '2027-02-01' })
  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'Use the format YYYY-MM-DD.' })
  expectedLaunch?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/** Only the fields sent change; send `null` to clear an optional one. */
export class UpdateComingSoonDto {
  @ApiPropertyOptional({ maxLength: 150 })
  @Required()
  @IsSafeText(2, 150)
  title?: string;

  @ApiPropertyOptional({ maxLength: 500, nullable: true, type: String })
  @IsOptional()
  @IsSafeText(1, 500)
  description?: string | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(32_767)
  subjectId?: number | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '2027-02-01' })
  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'Use the format YYYY-MM-DD.' })
  expectedLaunch?: string | null;

  @ApiPropertyOptional()
  @Required()
  @IsBoolean()
  isActive?: boolean;
}

// ---------------------------------------------------------------------------
// Motivational quotes (S-CAT-06)
// ---------------------------------------------------------------------------

/** A motivational quote as the team manages it, hidden ones included. */
export class BackofficeQuoteDto {
  @ApiProperty() @Expose() id!: number;
  @ApiProperty({ nullable: true, type: String, description: 'Null for an image-only item' })
  @Expose()
  quoteText!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() attribution!: string | null;
  @ApiProperty({
    enum: ContentPlacement,
    description: 'HOME: home screen; EMPTY_STATE: empty lists; BOTH',
  })
  @Expose()
  placement!: ContentPlacement;
  @ApiProperty({ description: 'Has an image (images are not managed here yet)' })
  @Expose()
  hasImage!: boolean;
  @ApiProperty({ description: 'Shown to students when true' }) @Expose() isActive!: boolean;
}

export class CreateQuoteDto {
  @ApiProperty({ maxLength: 500, example: 'Small steps every day add up.' })
  @IsSafeText(2, 500)
  quoteText!: string;

  @ApiPropertyOptional({ maxLength: 120, nullable: true, type: String })
  @IsOptional()
  @IsSafeText(1, 120)
  attribution?: string | null;

  @ApiPropertyOptional({ enum: ContentPlacement, default: ContentPlacement.BOTH })
  @IsOptional()
  @IsEnum(ContentPlacement)
  placement?: ContentPlacement;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/** Only the fields sent change; send `null` to clear the attribution. */
export class UpdateQuoteDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @Required()
  @IsSafeText(2, 500)
  quoteText?: string;

  @ApiPropertyOptional({ maxLength: 120, nullable: true, type: String })
  @IsOptional()
  @IsSafeText(1, 120)
  attribution?: string | null;

  @ApiPropertyOptional({ enum: ContentPlacement })
  @Required()
  @IsEnum(ContentPlacement)
  placement?: ContentPlacement;

  @ApiPropertyOptional()
  @Required()
  @IsBoolean()
  isActive?: boolean;
}
