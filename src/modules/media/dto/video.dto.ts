import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import { UploadStatus, VideoStatus } from '../../../generated/prisma/enums';

const ID_PATTERN = /^[1-9][0-9]{0,18}$/;

/** `POST /tutor/video-uploads` (T-VID-01). */
export class InitiateVideoUploadDto {
  @ApiProperty({ example: 'Lesson 3 - ගම්‍යතාව.mp4', maxLength: 255 })
  @IsSafeText(1, 255)
  fileName!: string;

  @ApiProperty({ example: 'video/mp4', description: 'One of UPLOAD_ALLOWED_VIDEO_TYPES' })
  @IsString()
  @MaxLength(100)
  mimeType!: string;

  @ApiProperty({ example: 734003200, description: 'Exact file size in bytes' })
  @IsInt()
  @Min(1)
  sizeBytes!: number;

  @ApiPropertyOptional({
    description: 'Duration read by the browser before uploading; used by the development stub',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(86_400)
  durationSeconds?: number;
}

export class PartUrlsRequestDto {
  @ApiProperty({ type: [Number], example: [1, 2, 3], description: 'Up to 100 part numbers' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  partNumbers!: number[];
}

export class CompletedPartDto {
  @ApiProperty() @IsInt() @Min(1) partNumber!: number;
  @ApiProperty({ description: 'ETag header returned by the part upload' })
  @IsString()
  @MaxLength(200)
  etag!: string;
}

export class CompleteVideoUploadDto {
  @ApiPropertyOptional({
    type: [CompletedPartDto],
    description: 'Parts with their ETags. Omit to use the parts the storage has received.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10_000)
  @ValidateNested({ each: true })
  @Type(() => CompletedPartDto)
  parts?: CompletedPartDto[];
}

export class UploadedPartDto {
  @ApiProperty() @Expose() partNumber!: number;
  @ApiProperty() @Expose() etag!: string;
  @ApiProperty() @Expose() sizeBytes!: number;
}

export class UploadSessionDto {
  @ApiProperty({ format: 'uuid' }) @Expose() uploadId!: string;
  @ExposeId() videoId!: bigint;
  @ApiProperty({ enum: UploadStatus }) @Expose() status!: UploadStatus;
  @ApiProperty() @Expose() fileName!: string;
  @ApiProperty() @Expose() sizeBytes!: number;
  @ApiProperty() @Expose() partSizeBytes!: number;
  @ApiProperty() @Expose() partCount!: number;
  @ApiProperty() @Expose() expiresAt!: Date;
  @ApiProperty({
    type: [UploadedPartDto],
    description: 'Parts already received, to resume a paused upload (T-VID-03)',
  })
  @ExposeNested(() => UploadedPartDto)
  uploadedParts!: UploadedPartDto[];
}

export class PartUrlDto {
  @ApiProperty() @Expose() partNumber!: number;
  @ApiProperty({ description: 'PUT the part body here; keep the ETag response header' })
  @Expose()
  url!: string;
}

export class PartUrlsDto {
  @ApiProperty() @Expose() expiresAt!: Date;
  @ApiProperty({ type: [PartUrlDto] }) @ExposeNested(() => PartUrlDto) parts!: PartUrlDto[];
}

/** Processing state of a video (T-VID-06, T-VID-09). */
/** `GET /tutor/video-uploads/options`: how the tutor app should upload. */
export class VideoUploadOptionsDto {
  @ApiProperty({
    enum: ['storage', 'mux'],
    description:
      '`storage`: resumable upload to our storage (POST /tutor/video-uploads). `mux`: POST /tutor/video-uploads/direct, then PUT the file to Mux.',
  })
  @Expose()
  method!: 'storage' | 'mux';

  @ApiProperty({ example: 4294967296 }) @Expose() maxSizeBytes!: number;

  @ApiProperty({ type: [String], example: ['video/mp4', 'video/quicktime'] })
  @Expose()
  allowedTypes!: string[];
}

/** `POST /tutor/video-uploads/direct`: a one-time Mux upload link (MUX_DIRECT_UPLOAD). */
export class DirectVideoUploadDto {
  @ExposeId('Video id (UPLOADING); poll GET /tutor/videos/{videoId} for its status')
  videoId!: bigint;

  @ApiProperty({
    description:
      'PUT the file here from the tutor app (no auth header). Large files may be sent in chunks with Content-Range, e.g. with @mux/upchunk, which also resumes after a dropped connection.',
  })
  @Expose()
  uploadUrl!: string;

  @ApiProperty({ description: 'The link stops accepting the file after this time' })
  @Expose()
  expiresAt!: Date;
}

export class VideoStatusDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ enum: VideoStatus }) @Expose() status!: VideoStatus;
  @ApiProperty({ nullable: true, type: String }) @Expose() failureReason!: string | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() durationSeconds!: number | null;
  @ApiProperty({ type: [String], example: ['360p', '720p'] }) @Expose() qualities!: string[];
  @ApiProperty({ nullable: true, type: String }) @Expose() thumbnailUrl!: string | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() fileName!: string | null;
  @ApiProperty() @Expose() updatedAt!: Date;
}

/** Attach an uploaded video to a lesson or as the course preview. */
export class AttachVideoDto {
  @ApiProperty({ example: '12' })
  @Matches(ID_PATTERN)
  videoId!: string;
}

// ---------------------------------------------------------------------------
// Processing webhook (signed by the transcoding pipeline)
// ---------------------------------------------------------------------------

const QUALITY_LABELS = ['360p', '720p', '1080p'] as const;
export type QualityLabel = (typeof QUALITY_LABELS)[number];

export class WebhookRenditionDto {
  @ApiProperty({ enum: QUALITY_LABELS }) @IsIn(QUALITY_LABELS) quality!: QualityLabel;
  @ApiProperty() @IsInt() @Min(1) bitrateKbps!: number;
  @ApiProperty({ example: 'videos/12/hls/720p/index.m3u8' })
  @IsString()
  @MaxLength(500)
  playlistKey!: string;
}

export class VideoWebhookDto {
  @ApiPropertyOptional({ example: '12', description: 'Our video id (or send jobId)' })
  @IsOptional()
  @Matches(ID_PATTERN)
  videoId?: string;

  @ApiPropertyOptional({ description: "The provider's job or asset id" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  jobId?: string;

  @ApiProperty({ enum: ['PROCESSING', 'READY', 'FAILED'] })
  @IsIn(['PROCESSING', 'READY', 'FAILED'])
  status!: 'PROCESSING' | 'READY' | 'FAILED';

  @ApiPropertyOptional({ example: 'videos/12/hls/master.m3u8' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  hlsManifestKey?: string;

  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) durationSeconds?: number;

  @ApiPropertyOptional({ type: [WebhookRenditionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => WebhookRenditionDto)
  renditions?: WebhookRenditionDto[];

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) thumbnailKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) failureReason?: string;
}
