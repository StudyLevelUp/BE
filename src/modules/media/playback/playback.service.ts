import { posix } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { toDto } from '../../../common/serialization/serialization';
import { isBigIntId } from '../../../common/utils/ids';
import type { AppConfig } from '../../../config/app-config';
import type { AppConfigService } from '../../../config/config.module';
import type { Prisma } from '../../../generated/prisma/client';
import { VideoQuality, VideoStatus } from '../../../generated/prisma/enums';
import { PrismaService } from '../../../prisma/prisma.service';
import { PlaybackDto } from '../dto/playback.dto';
import { MediaUrlService } from '../media-url.service';
import { StorageService } from '../storage/storage.service';
import { MuxClient } from '../video/mux/mux.client';
import { muxPlaybackId } from '../video/mux/mux-video-processing.provider';
import { resolvePlaylistKey, rewriteHlsPlaylist } from './hls-playlist';

/** Route prefix of PlaybackController below /api/v1. */
export const PLAYBACK_ROUTE = 'media/playback';

const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
/** Upper bound for one viewing session's links, however long the video. */
const MAX_SESSION_SECONDS = 6 * 3600;

const QUALITY_LABELS: Record<VideoQuality, string> = {
  [VideoQuality.Q360P]: '360p',
  [VideoQuality.Q720P]: '720p',
  [VideoQuality.Q1080P]: '1080p',
};

export function videoQualityLabel(quality: VideoQuality): string {
  return QUALITY_LABELS[quality];
}

/** Columns PlaybackService needs; spread into a Prisma `select`. */
export const playableVideoSelect = {
  id: true,
  status: true,
  hlsManifestKey: true,
  durationSeconds: true,
  renditions: { select: { quality: true }, orderBy: { bitrateKbps: 'asc' } },
  thumbnailFile: { select: { storageKey: true } },
} satisfies Prisma.VideoSelect;

export type PlayableVideo = Prisma.VideoGetPayload<{ select: typeof playableVideoSelect }>;

interface PlaybackTokenPayload {
  vid: string;
}

/**
 * Protected HLS playback (S-PLY-06, S-CRS-02, DESIGN A22).
 *
 * Callers decide who may watch (EnrolmentGuard, free preview, course
 * preview); this service then issues an opaque playback token: a JWT with
 * its own audience, scoped to one video. Its lifetime is the signed-URL TTL
 * (10 minutes) plus the video's duration, capped at 6 hours: HLS players
 * load variant playlists lazily and media segments for as long as the video
 * plays, so links that died after 10 minutes would stop a long lesson half
 * way through.
 */
@Injectable()
export class PlaybackService {
  private readonly auth: AppConfig['auth'];
  private readonly hlsTtlSeconds: number;
  private readonly apiPublicUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly storage: StorageService,
    private readonly mediaUrls: MediaUrlService,
    private readonly mux: MuxClient,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.auth = config.get('auth', { infer: true });
    this.hlsTtlSeconds = config.get('storage', { infer: true }).hlsUrlTtlSeconds;
    this.apiPublicUrl = config.get('apps', { infer: true }).apiPublicUrl;
  }

  /** Playback info for a video the caller is allowed to watch. 409 unless READY. */
  async createPlayback(video: PlayableVideo): Promise<PlaybackDto> {
    if (video.status !== VideoStatus.READY || !video.hlsManifestKey) {
      throw AppException.conflict(
        ErrorCode.VIDEO_NOT_READY,
        'This video is still being prepared. Please try again in a few minutes.',
      );
    }
    const ttlSeconds = this.sessionTtlSeconds(video.durationSeconds);
    const qualities = video.renditions.map((rendition) => videoQualityLabel(rendition.quality));
    const muxId = muxPlaybackId(video.hlsManifestKey);
    if (muxId) {
      // Streamed by Mux: a link signed by our Mux signing key (public when none is set).
      return toDto(PlaybackDto, {
        videoId: video.id,
        manifestUrl: this.mux.streamUrl(muxId, ttlSeconds),
        expiresAt: new Date(Date.now() + ttlSeconds * 1000),
        durationSeconds: video.durationSeconds,
        qualities,
        thumbnailUrl: video.thumbnailFile
          ? await this.mediaUrls.viewUrl(video.thumbnailFile)
          : this.mux.thumbnailUrl(muxId, ttlSeconds),
      });
    }
    const token = await this.jwt.signAsync(
      { vid: video.id.toString() } satisfies PlaybackTokenPayload,
      {
        secret: this.auth.accessSecret,
        algorithm: 'HS256',
        issuer: this.auth.issuer,
        audience: this.playbackAudience,
        expiresIn: ttlSeconds,
      },
    );
    const manifestName = posix.basename(video.hlsManifestKey);
    return toDto(PlaybackDto, {
      videoId: video.id,
      manifestUrl: `${this.apiPublicUrl}/api/v1/${PLAYBACK_ROUTE}/${token}/${encodeURIComponent(manifestName)}`,
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      durationSeconds: video.durationSeconds,
      qualities,
      thumbnailUrl: await this.mediaUrls.viewUrl(video.thumbnailFile),
    });
  }

  /** The playlist at `path` (below the video's HLS folder), with presigned segments. */
  async renderPlaylist(token: string, path: string): Promise<string> {
    const videoId = await this.verifyToken(token);
    const video = await this.prisma.video.findFirst({
      where: { id: videoId, status: VideoStatus.READY },
      select: { hlsManifestKey: true, durationSeconds: true },
    });
    if (!video?.hlsManifestKey) throw AppException.notFound('This video is no longer available.');

    const baseDir = posix.dirname(video.hlsManifestKey);
    const playlistKey = resolvePlaylistKey(baseDir, path);
    if (!playlistKey) throw AppException.notFound();
    const text = await this.storage.getObjectText(playlistKey, MAX_PLAYLIST_BYTES);
    if (text === null) throw AppException.notFound();

    const segmentTtl = this.sessionTtlSeconds(video.durationSeconds);
    return rewriteHlsPlaylist(text, playlistKey, baseDir, (key) =>
      this.storage.presignGet(key, segmentTtl),
    );
  }

  private async verifyToken(token: string): Promise<bigint> {
    try {
      const payload = await this.jwt.verifyAsync<PlaybackTokenPayload>(token, {
        secret: this.auth.accessSecret,
        algorithms: ['HS256'],
        issuer: this.auth.issuer,
        audience: this.playbackAudience,
      });
      if (typeof payload.vid === 'string' && isBigIntId(payload.vid)) return BigInt(payload.vid);
    } catch {
      // fall through: expired, tampered or not a playback token
    }
    throw AppException.forbidden(
      ErrorCode.PLAYBACK_TOKEN_INVALID,
      'This video link has expired. Please reopen the lesson.',
    );
  }

  /** Distinct from the API audience, so access tokens and playback tokens never mix. */
  private get playbackAudience(): string {
    return `${this.auth.audience}:playback`;
  }

  private sessionTtlSeconds(durationSeconds: number | null): number {
    return Math.min(this.hlsTtlSeconds + (durationSeconds ?? 0), MAX_SESSION_SECONDS);
  }
}
