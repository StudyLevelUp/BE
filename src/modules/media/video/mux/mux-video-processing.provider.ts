import { Logger } from '@nestjs/common';
import { VideoQuality } from '../../../../generated/prisma/enums';
import type { StorageService } from '../../storage/storage.service';
import {
  VideoProcessingProvider,
  type VideoProcessingRequest,
  type VideoProcessingResult,
  type VideoRenditionResult,
} from '../video-processing.provider';
import { type MuxAsset, type MuxClient, muxJobId } from './mux.client';

/** How long Mux may take to start downloading the source (its queue can be slow). */
const SOURCE_URL_TTL_SECONDS = 24 * 3600;

/**
 * The manifest key a Mux video is stored with: inside the video's own folder
 * (so VideoStatusService accepts it and deletion stays scoped), naming the
 * playback id. No object exists at this key; PlaybackService sends players
 * to Mux instead.
 */
export function muxManifestKey(outputPrefix: string, playbackId: string): string {
  return `${outputPrefix}mux/${playbackId}.m3u8`;
}

/** The Mux playback id in a manifest key, or null for a video stored by this API. */
export function muxPlaybackId(manifestKey: string | null): string | null {
  return manifestKey ? (/\/mux\/([A-Za-z0-9]+)\.m3u8$/.exec(manifestKey)?.[1] ?? null) : null;
}

const TIERS: { tier: string; quality: VideoQuality; bitrateKbps: number }[] = [
  { tier: '360p', quality: VideoQuality.Q360P, bitrateKbps: 800 },
  { tier: '720p', quality: VideoQuality.Q720P, bitrateKbps: 2500 },
  { tier: '1080p', quality: VideoQuality.Q1080P, bitrateKbps: 5000 },
];

/** The qualities Mux streams for an asset of this resolution tier. */
function renditions(outputPrefix: string, tier: string | undefined): VideoRenditionResult[] {
  const max = TIERS.findIndex((entry) => entry.tier === tier);
  const upTo = max === -1 ? TIERS.length - 1 : max;
  return TIERS.slice(0, upTo + 1).map(({ tier: name, quality, bitrateKbps }) => ({
    quality,
    bitrateKbps,
    playlistKey: `${outputPrefix}mux/${name}.m3u8`,
  }));
}

/** What a Mux asset means for the video (VideoStatusService applies it). */
export function muxAssetResult(asset: MuxAsset, outputPrefix: string): VideoProcessingResult {
  if (asset.status === 'errored') {
    const reason =
      asset.errors?.messages?.join(' ') ?? asset.errors?.type ?? 'Mux could not process the video.';
    return { status: 'FAILED', failureReason: reason };
  }
  const playbackId = asset.playback_ids?.[0]?.id;
  if (asset.status !== 'ready' || !playbackId) return { status: 'PROCESSING' };
  return {
    status: 'READY',
    hlsManifestKey: muxManifestKey(outputPrefix, playbackId),
    durationSeconds: Math.max(1, Math.round(asset.duration ?? 0)),
    renditions: renditions(outputPrefix, asset.resolution_tier),
    thumbnailKey: null,
  };
}

/**
 * VIDEO_PROCESSING_PROVIDER=mux. The tutor uploads to our storage as before;
 * Mux then downloads the source through a signed URL, encodes and streams it.
 * MuxStatusPoller picks up the result. The source stays in our storage.
 */
export class MuxVideoProcessingProvider extends VideoProcessingProvider {
  private readonly logger = new Logger(MuxVideoProcessingProvider.name);

  constructor(
    private readonly mux: MuxClient,
    private readonly storage: StorageService,
  ) {
    super();
  }

  async start(request: VideoProcessingRequest): Promise<{ jobId: string | null }> {
    const sourceUrl = await this.storage.presignGet(request.sourceKey, SOURCE_URL_TTL_SECONDS);
    const asset = await this.mux.createAsset(sourceUrl, `video:${request.videoId.toString()}`);
    this.logger.log(
      { videoId: request.videoId.toString(), assetId: asset.id },
      'Mux asset created',
    );
    return { jobId: muxJobId.asset(asset.id) };
  }
}
