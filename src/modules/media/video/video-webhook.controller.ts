import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import {
  ApiHeader,
  ApiNoContentResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Public } from '../../../common/decorators/auth.decorators';
import { ErrorResponseDto } from '../../../common/dto/error-response.dto';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { VideoQuality } from '../../../generated/prisma/enums';
import { type QualityLabel, VideoWebhookDto } from '../dto/video.dto';
import type { VideoProcessingResult } from './video-processing.provider';
import { VideoStatusService, type VideoRef } from './video-status.service';
import {
  SIGNATURE_HEADER,
  SIGNATURE_TOLERANCE_SECONDS,
  TIMESTAMP_HEADER,
  WebhookSignatureGuard,
} from './webhook-signature.guard';

const QUALITY_BY_LABEL: Readonly<Record<QualityLabel, VideoQuality>> = {
  '360p': VideoQuality.Q360P,
  '720p': VideoQuality.Q720P,
  '1080p': VideoQuality.Q1080P,
};

/** Maps the webhook body to a processing result (400 when a READY report is incomplete). */
export function webhookResult(dto: VideoWebhookDto): VideoProcessingResult {
  switch (dto.status) {
    case 'PROCESSING':
      return { status: 'PROCESSING' };
    case 'FAILED':
      return { status: 'FAILED', failureReason: dto.failureReason ?? 'Processing failed.' };
    case 'READY':
      if (!dto.hlsManifestKey || !dto.durationSeconds) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          'A READY report needs hlsManifestKey and durationSeconds.',
        );
      }
      return {
        status: 'READY',
        hlsManifestKey: dto.hlsManifestKey,
        durationSeconds: dto.durationSeconds,
        renditions: (dto.renditions ?? []).map((rendition) => ({
          quality: QUALITY_BY_LABEL[rendition.quality],
          bitrateKbps: rendition.bitrateKbps,
          playlistKey: rendition.playlistKey,
        })),
        thumbnailKey: dto.thumbnailKey ?? null,
      };
  }
}

@ApiTags('Media: processing webhook')
@Controller('media')
export class VideoWebhookController {
  constructor(private readonly status: VideoStatusService) {}

  @Post('video-webhook')
  @Public()
  @UseGuards(WebhookSignatureGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Transcoding status callback (T-VID-06)',
    description: `For the processing pipeline, not the apps. Sign \`<timestamp>.<raw body>\` with HMAC-SHA-256 and VIDEO_WEBHOOK_SECRET; send \`${SIGNATURE_HEADER}: sha256=<hex>\` and \`${TIMESTAMP_HEADER}: <unix seconds>\` (±${SIGNATURE_TOLERANCE_SECONDS} s). Output keys must be under \`videos/<videoId>/\`. Idempotent.`,
  })
  @ApiHeader({ name: SIGNATURE_HEADER, required: true })
  @ApiHeader({ name: TIMESTAMP_HEADER, required: true })
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'WEBHOOK_SIGNATURE_INVALID' })
  async receive(@Body() dto: VideoWebhookDto): Promise<void> {
    let ref: VideoRef;
    if (dto.videoId) ref = { videoId: BigInt(dto.videoId) };
    else if (dto.jobId) ref = { jobId: dto.jobId };
    else throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, 'Send videoId or jobId.');
    await this.status.apply(ref, webhookResult(dto));
  }
}
