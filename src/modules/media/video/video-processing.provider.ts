import type { VideoQuality } from '../../../generated/prisma/enums';

export interface VideoProcessingRequest {
  videoId: bigint;
  /** Uploaded source object. */
  sourceKey: string;
  /** Where all output must be written (`videos/<id>/`), so cleanup can find it. */
  outputPrefix: string;
  /** Duration the tutor's browser read from the file before uploading, if any. */
  clientDurationSeconds: number | null;
}

export interface VideoRenditionResult {
  quality: VideoQuality;
  bitrateKbps: number;
  playlistKey: string;
}

/** What a transcoding provider reports back (stub, webhook, or polling). */
export type VideoProcessingResult =
  | { status: 'PROCESSING' }
  | {
      status: 'READY';
      hlsManifestKey: string;
      durationSeconds: number;
      renditions: VideoRenditionResult[];
      thumbnailKey: string | null;
    }
  | { status: 'FAILED'; failureReason: string };

/**
 * Turns an uploaded source video into HLS (T-VID-02/06). Implementations are
 * swapped by VIDEO_PROCESSING_PROVIDER: `local` (development stub), `ffmpeg`
 * (transcodes in this process) or `webhook` (a real pipeline such as AWS MediaConvert, Mux or Cloudflare
 * Stream that reports back to the signed webhook). Results are applied by
 * VideoStatusService, never by the provider writing to the database itself.
 */
export abstract class VideoProcessingProvider {
  /** Starts processing. Returns the provider's job or asset id, if it has one. */
  abstract start(request: VideoProcessingRequest): Promise<{ jobId: string | null }>;
}
