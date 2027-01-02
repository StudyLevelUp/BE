import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, Min } from 'class-validator';
import { ExposeId, ExposeNested, ExposeNullableId } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { AttachmentKind, LessonVisibility, PpqDisplayMode } from '../../../generated/prisma/enums';
import { VideoStatusDto } from '../../media/dto/video.dto';
import { SyllabusLabelDto } from '../../subjects/dto/reference.dto';

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** T-STR-01, T-STR-05. */
export class CreateUnitDto {
  @ApiProperty({ example: 'ගතිකය', maxLength: 200 }) @IsSafeText(1, 200) title!: string;
  @ApiPropertyOptional({ nullable: true, description: 'National syllabus unit (T-STR-05)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  syllabusUnitId?: number | null;
}

export class UpdateUnitDto {
  @ApiPropertyOptional() @IsOptional() @IsSafeText(1, 200) title?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(1) syllabusUnitId?:
    number | null;
}

/** T-STR-02, T-STR-05. */
export class CreateSubunitDto {
  @ApiProperty({ example: 'නිව්ටන්ගේ නියම', maxLength: 200 }) @IsSafeText(1, 200) title!: string;
  @ApiPropertyOptional({ nullable: true, description: 'National syllabus subunit (T-STR-05)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  syllabusSubunitId?: number | null;
}

export class UpdateSubunitDto {
  @ApiPropertyOptional() @IsOptional() @IsSafeText(1, 200) title?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(1) syllabusSubunitId?:
    number | null;
}

/** T-STR-03, T-STR-06, T-STR-07, T-PPQ-01. */
export class CreateLessonDto {
  @ApiProperty({ example: 'Lesson 1: බලය සහ ත්වරණය', maxLength: 200 })
  @IsSafeText(1, 200)
  title!: string;
  @ApiPropertyOptional({ nullable: true, maxLength: 10_000 })
  @IsOptional()
  @IsSafeText(1, 10_000)
  description?: string | null;
  @ApiPropertyOptional({ enum: LessonVisibility, default: LessonVisibility.DRAFT })
  @IsOptional()
  @IsEnum(LessonVisibility)
  visibility?: LessonVisibility;
  @ApiPropertyOptional({ default: false, description: 'Open to visitors (T-STR-07)' })
  @IsOptional()
  @IsBoolean()
  isFreePreview?: boolean;
  @ApiPropertyOptional({
    enum: PpqDisplayMode,
    nullable: true,
    description: 'Null: use the course setting',
  })
  @IsOptional()
  @IsEnum(PpqDisplayMode)
  ppqDisplayMode?: PpqDisplayMode | null;
}

/** Title and description are text edits; visibility, free preview and display mode are structural. */
export class UpdateLessonDto {
  @ApiPropertyOptional() @IsOptional() @IsSafeText(1, 200) title?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsSafeText(1, 10_000) description?:
    string | null;
  @ApiPropertyOptional({ enum: LessonVisibility })
  @IsOptional()
  @IsEnum(LessonVisibility)
  visibility?: LessonVisibility;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isFreePreview?: boolean;
  @ApiPropertyOptional({ enum: PpqDisplayMode, nullable: true })
  @IsOptional()
  @IsEnum(PpqDisplayMode)
  ppqDisplayMode?: PpqDisplayMode | null;
}

/** Multipart fields sent with an attachment file (T-VID-07). */
export class CreateAttachmentDto {
  @ApiPropertyOptional({ maxLength: 200, description: 'Defaults to the file name' })
  @IsOptional()
  @IsSafeText(1, 200)
  displayName?: string;
  @ApiPropertyOptional({ enum: AttachmentKind, default: AttachmentKind.NOTES })
  @IsOptional()
  @IsEnum(AttachmentKind)
  kind?: AttachmentKind;
}

export class UpdateAttachmentDto {
  @ApiPropertyOptional() @IsOptional() @IsSafeText(1, 200) displayName?: string;
  @ApiPropertyOptional({ enum: AttachmentKind })
  @IsOptional()
  @IsEnum(AttachmentKind)
  kind?: AttachmentKind;
}

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

export class TutorAttachmentDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() displayName!: string;
  @ApiProperty({ enum: AttachmentKind }) @Expose() kind!: AttachmentKind;
  @ApiProperty() @Expose() position!: number;
  @ApiProperty() @Expose() fileName!: string;
  @ApiProperty() @Expose() sizeBytes!: number;
  @ApiProperty({ description: 'Short-lived download link' }) @Expose() downloadUrl!: string;
}

/** Lesson row in the curriculum tree. */
export class TutorLessonSummaryDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() position!: number;
  @ApiProperty({ enum: LessonVisibility }) @Expose() visibility!: LessonVisibility;
  @ApiProperty() @Expose() isFreePreview!: boolean;
  @ApiProperty({ enum: PpqDisplayMode, nullable: true })
  @Expose()
  ppqDisplayMode!: PpqDisplayMode | null;
  @ExposeNullableId() videoId!: bigint | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'UPLOADING | PROCESSING | READY | FAILED',
  })
  @Expose()
  videoStatus!: string | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() durationSeconds!: number | null;
  @ApiProperty() @Expose() attachmentCount!: number;
  @ApiProperty() @Expose() pastPaperQuestionCount!: number;
  @ApiProperty() @Expose() quizCount!: number;
  @ApiProperty({ description: 'Questions inside the video' })
  @Expose()
  videoQuestionCount!: number;
}

export class TutorSubunitDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() position!: number;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusSubunit!: SyllabusLabelDto | null;
  @ApiProperty({ type: [TutorLessonSummaryDto] })
  @ExposeNested(() => TutorLessonSummaryDto)
  lessons!: TutorLessonSummaryDto[];
}

export class TutorUnitDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() position!: number;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusUnit!: SyllabusLabelDto | null;
  @ApiProperty({ type: [TutorSubunitDto] })
  @ExposeNested(() => TutorSubunitDto)
  subunits!: TutorSubunitDto[];
}

/** The whole course structure for the editor (T-STR-01..07). */
export class CurriculumDto {
  @ExposeId() courseId!: bigint;
  @ApiProperty({ type: [TutorUnitDto] }) @ExposeNested(() => TutorUnitDto) units!: TutorUnitDto[];
}

/** One lesson with its video and attachments. */
export class TutorLessonDto {
  @ExposeId() id!: bigint;
  @ExposeId() subunitId!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() description!: string | null;
  @ApiProperty() @Expose() position!: number;
  @ApiProperty({ enum: LessonVisibility }) @Expose() visibility!: LessonVisibility;
  @ApiProperty() @Expose() isFreePreview!: boolean;
  @ApiProperty({ enum: PpqDisplayMode, nullable: true })
  @Expose()
  ppqDisplayMode!: PpqDisplayMode | null;
  @ApiProperty({ enum: PpqDisplayMode, description: 'Lesson setting, else the course setting' })
  @Expose()
  effectivePpqDisplayMode!: PpqDisplayMode;
  @ApiProperty({ type: VideoStatusDto, nullable: true })
  @ExposeNested(() => VideoStatusDto)
  video!: VideoStatusDto | null;
  @ApiProperty({ type: [TutorAttachmentDto] })
  @ExposeNested(() => TutorAttachmentDto)
  attachments!: TutorAttachmentDto[];
  @ApiProperty() @Expose() chapterCount!: number;
  @ApiProperty() @Expose() pastPaperQuestionCount!: number;
}
