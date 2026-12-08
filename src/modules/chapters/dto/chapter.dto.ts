import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { ExposeId, ExposeNested, ExposeNullableId } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { SyllabusLabelDto } from '../../subjects/dto/reference.dto';

/** Longest video we accept a chapter mark for: 24 hours. */
export const MAX_CHAPTER_SECONDS = 86_400;

/** T-VID-04, T-VID-05. */
export class CreateChapterDto {
  @ApiProperty({
    example: 754,
    description: 'Seconds from the start; less than the video duration',
  })
  @IsInt()
  @Min(0)
  @Max(MAX_CHAPTER_SECONDS)
  startSeconds!: number;

  @ApiProperty({ example: '2019 Q4: ප්‍රක්ෂේපණ චලිතය', maxLength: 200 })
  @IsSafeText(1, 200)
  title!: string;

  @ApiPropertyOptional({ nullable: true, description: 'Syllabus subunit of the course subject' })
  @IsOptional()
  @IsInt()
  @Min(1)
  syllabusSubunitId?: number | null;
}

export class UpdateChapterDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_CHAPTER_SECONDS)
  startSeconds?: number;
  @ApiPropertyOptional() @IsOptional() @IsSafeText(1, 200) title?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsInt() @Min(1) syllabusSubunitId?:
    number | null;
}

export class TutorChapterDto {
  @ExposeId() id!: bigint;
  @ExposeId() videoId!: bigint;
  @ApiProperty() @Expose() startSeconds!: number;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ type: SyllabusLabelDto, nullable: true })
  @ExposeNested(() => SyllabusLabelDto)
  syllabusSubunit!: SyllabusLabelDto | null;
  @ExposeNullableId('Past-paper question linked to this chapter (T-PPQ-03)')
  pastPaperQuestionId!: bigint | null;
}

/** All chapters of a video, in time order. */
export class VideoChaptersDto {
  @ExposeId() videoId!: bigint;
  @ApiProperty({ nullable: true, type: Number }) @Expose() durationSeconds!: number | null;
  @ApiProperty({ type: [TutorChapterDto] })
  @ExposeNested(() => TutorChapterDto)
  chapters!: TutorChapterDto[];
}
