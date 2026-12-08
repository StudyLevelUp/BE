import { posix } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { VideoQuality } from '../../../generated/prisma/enums';
import { StorageService } from '../storage/storage.service';
import { VideoProcessingProvider, type VideoProcessingRequest } from './video-processing.provider';
import { VideoStatusService } from './video-status.service';

/** Duration used when the browser could not read the file's duration. */
const FALLBACK_DURATION_SECONDS = 60;

/**
 * Development stub (VIDEO_PROCESSING_PROVIDER=local; refused in production).
 * Does not transcode: it writes a one-segment VOD playlist that points at the
 * uploaded file and marks the video READY straight away, so the whole
 * upload -> ready -> playback flow can be exercised without a transcoder.
 * Browsers that play MP4 only through MSE (hls.js) may not play the stub's
 * output; Safari and native players generally do.
 */
@Injectable()
export class LocalVideoProcessingProvider extends VideoProcessingProvider {
  private readonly logger = new Logger(LocalVideoProcessingProvider.name);

  constructor(
    private readonly storage: StorageService,
    private readonly status: VideoStatusService,
  ) {
    super();
  }

  async start(request: VideoProcessingRequest): Promise<{ jobId: string | null }> {
    const duration = request.clientDurationSeconds ?? FALLBACK_DURATION_SECONDS;
    const manifestKey = `${request.outputPrefix}master.m3u8`;
    const variantKey = `${request.outputPrefix}stub/index.m3u8`;
    const segment = posix.relative(posix.dirname(variantKey), request.sourceKey);

    const master = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720',
      'stub/index.m3u8',
      '',
    ].join('\n');
    const variant = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      `#EXT-X-TARGETDURATION:${duration}`,
      '#EXT-X-PLAYLIST-TYPE:VOD',
      '#EXT-X-MEDIA-SEQUENCE:0',
      `#EXTINF:${duration}.0,`,
      segment,
      '#EXT-X-ENDLIST',
      '',
    ].join('\n');
    await this.storage.putObject(variantKey, Buffer.from(variant), 'application/vnd.apple.mpegurl');
    await this.storage.putObject(manifestKey, Buffer.from(master), 'application/vnd.apple.mpegurl');

    await this.status.apply(
      { videoId: request.videoId },
      {
        status: 'READY',
        hlsManifestKey: manifestKey,
        durationSeconds: duration,
        renditions: [{ quality: VideoQuality.Q720P, bitrateKbps: 2500, playlistKey: variantKey }],
        thumbnailKey: null,
      },
    );
    this.logger.log({ videoId: request.videoId.toString() }, 'Local stub marked the video ready');
    return { jobId: null };
  }
}
