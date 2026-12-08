import { Injectable, Logger } from '@nestjs/common';
import { VideoProcessingProvider, type VideoProcessingRequest } from './video-processing.provider';

/**
 * Production wiring (VIDEO_PROCESSING_PROVIDER=webhook). The transcoding
 * pipeline runs outside the API: typically a storage event on
 * `videos/<id>/source/` starts an AWS MediaConvert job (or the file is pulled
 * by Mux / Cloudflare Stream), which writes HLS output under `videos/<id>/`
 * and reports progress to `POST /api/v1/media/video-webhook`, signed with
 * VIDEO_WEBHOOK_SECRET. To call a provider's API directly instead, replace
 * this class; nothing else changes.
 */
@Injectable()
export class WebhookVideoProcessingProvider extends VideoProcessingProvider {
  private readonly logger = new Logger(WebhookVideoProcessingProvider.name);

  start(request: VideoProcessingRequest): Promise<{ jobId: string | null }> {
    this.logger.log(
      { videoId: request.videoId.toString(), sourceKey: request.sourceKey },
      'Waiting for the processing webhook',
    );
    return Promise.resolve({ jobId: null });
  }
}
