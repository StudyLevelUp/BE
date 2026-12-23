import { createSign } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../../config/app-config';
import type { AppConfigService } from '../../../../config/config.module';

const API = 'https://api.mux.com/video/v1';
const REQUEST_TIMEOUT_MS = 20_000;

/** The parts of a Mux asset this API reads. */
export interface MuxAsset {
  id: string;
  status: 'preparing' | 'ready' | 'errored';
  duration?: number;
  resolution_tier?: string;
  playback_ids?: { id: string; policy: 'public' | 'signed' }[];
  errors?: { type?: string; messages?: string[] };
}

/** The parts of a Mux direct upload this API reads. */
export interface MuxUpload {
  id: string;
  /** Where the browser PUTs the file (only in the create response). */
  url?: string;
  status: 'waiting' | 'asset_created' | 'errored' | 'cancelled' | 'timed_out';
  asset_id?: string;
  error?: { type?: string; message?: string };
}

/**
 * How a video's `provider_job_id` names its Mux object: `mux:<asset id>` once
 * Mux has the video, `mux-upload:<upload id>` while a direct upload is open.
 */
export const muxJobId = {
  asset: (assetId: string) => `mux:${assetId}`,
  upload: (uploadId: string) => `mux-upload:${uploadId}`,
  parse(jobId: string | null): { kind: 'asset' | 'upload'; id: string } | null {
    if (jobId?.startsWith('mux:')) return { kind: 'asset', id: jobId.slice(4) };
    if (jobId?.startsWith('mux-upload:')) return { kind: 'upload', id: jobId.slice(11) };
    return null;
  },
};

/** A Mux API call that failed; `status` is the HTTP status (0 when unreachable). */
export class MuxApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'MuxApiError';
  }
}

/**
 * Minimal Mux Video client: create an asset from a URL Mux downloads
 * (VIDEO_PROCESSING_PROVIDER=mux) or a direct upload the browser sends the
 * file to (MUX_DIRECT_UPLOAD), read and delete them, and sign playback
 * links. Plain fetch, so there is no SDK to keep up to date.
 */
@Injectable()
export class MuxClient {
  private readonly settings: AppConfig['video']['mux'];

  constructor(@Inject(ConfigService) config: AppConfigService) {
    this.settings = config.get('video', { infer: true }).mux;
  }

  /** True when an access token is configured. */
  get enabled(): boolean {
    return Boolean(this.settings.tokenId && this.settings.tokenSecret);
  }

  /** True when the tutor app may upload straight to Mux. */
  get directUpload(): boolean {
    return this.enabled && this.settings.directUpload;
  }

  /** True when playback links are signed (a signing key is configured). */
  get signed(): boolean {
    return this.settings.signingKey !== null;
  }

  /** Starts an asset that Mux downloads from `inputUrl`. */
  async createAsset(inputUrl: string, passthrough: string): Promise<MuxAsset> {
    return this.request<MuxAsset>('POST', '/assets', {
      input: [{ url: inputUrl }],
      ...this.assetSettings(passthrough),
    });
  }

  /**
   * Opens a direct upload: the browser PUTs the file to the returned `url`
   * (only from `corsOrigin`) within `timeoutSeconds`; Mux then creates the
   * asset with the same settings as createAsset.
   */
  async createUpload(
    corsOrigin: string,
    timeoutSeconds: number,
    passthrough: string,
  ): Promise<MuxUpload & { url: string }> {
    const upload = await this.request<MuxUpload>('POST', '/uploads', {
      cors_origin: corsOrigin,
      timeout: timeoutSeconds,
      new_asset_settings: this.assetSettings(passthrough),
    });
    if (!upload.url) throw new MuxApiError(0, 'Mux returned an upload without a URL');
    return { ...upload, url: upload.url };
  }

  getUpload(uploadId: string): Promise<MuxUpload> {
    return this.request<MuxUpload>('GET', `/uploads/${encodeURIComponent(uploadId)}`);
  }

  /** Cancels a direct upload that has not finished; a finished or gone one is left alone. */
  async cancelUpload(uploadId: string): Promise<void> {
    try {
      await this.request('PUT', `/uploads/${encodeURIComponent(uploadId)}/cancel`);
    } catch (error: unknown) {
      // 404: gone; 400: no longer waiting (finished, cancelled or timed out).
      if (error instanceof MuxApiError && (error.status === 404 || error.status === 400)) return;
      throw error;
    }
  }

  /** Deletes what a `provider_job_id` names: the asset, or the open upload. */
  async deleteJob(jobId: string): Promise<void> {
    const job = muxJobId.parse(jobId);
    if (job?.kind === 'asset') await this.deleteAsset(job.id);
    else if (job?.kind === 'upload') {
      const upload = await this.getUpload(job.id).catch(() => null);
      if (upload?.asset_id) await this.deleteAsset(upload.asset_id);
      else await this.cancelUpload(job.id);
    }
  }

  getAsset(assetId: string): Promise<MuxAsset> {
    return this.request<MuxAsset>('GET', `/assets/${encodeURIComponent(assetId)}`);
  }

  /** Deletes an asset; one that is already gone counts as deleted. */
  async deleteAsset(assetId: string): Promise<void> {
    try {
      await this.request('DELETE', `/assets/${encodeURIComponent(assetId)}`);
    } catch (error: unknown) {
      if (error instanceof MuxApiError && error.status === 404) return;
      throw error;
    }
  }

  /** HLS URL of a playback id; signed for `ttlSeconds` when a signing key is set. */
  streamUrl(playbackId: string, ttlSeconds: number): string {
    const url = `https://stream.mux.com/${encodeURIComponent(playbackId)}.m3u8`;
    return this.signed ? `${url}?token=${this.token(playbackId, 'v', ttlSeconds)}` : url;
  }

  /** Poster image of a playback id; signed like the stream. */
  thumbnailUrl(playbackId: string, ttlSeconds: number): string {
    const url = `https://image.mux.com/${encodeURIComponent(playbackId)}/thumbnail.jpg`;
    return this.signed ? `${url}?token=${this.token(playbackId, 't', ttlSeconds)}` : url;
  }

  /** Mux playback JWT (RS256, key id in the header, audience v = video, t = thumbnail). */
  token(playbackId: string, audience: 'v' | 't', ttlSeconds: number): string {
    const key = this.settings.signingKey;
    if (!key) throw new Error('Mux signing key is not configured');
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const header = encode({ alg: 'RS256', typ: 'JWT', kid: key.id });
    const payload = encode({
      sub: playbackId,
      aud: audience,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      kid: key.id,
    });
    const signature = createSign('RSA-SHA256')
      .update(`${header}.${payload}`)
      .sign(key.privateKeyPem)
      .toString('base64url');
    return `${header}.${payload}.${signature}`;
  }

  private assetSettings(passthrough: string) {
    return {
      playback_policy: [this.signed ? 'signed' : 'public'],
      video_quality: this.settings.videoQuality,
      passthrough,
    };
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { tokenId, tokenSecret } = this.settings;
    if (!tokenId || !tokenSecret) throw new MuxApiError(0, 'Mux access token is not configured');
    let res: Response;
    try {
      res = await fetch(`${API}${path}`, {
        method,
        headers: {
          Authorization: `Basic ${Buffer.from(`${tokenId}:${tokenSecret}`).toString('base64')}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error: unknown) {
      throw new MuxApiError(0, `Mux could not be reached: ${String(error)}`);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new MuxApiError(
        res.status,
        `Mux ${method} ${path} failed (${res.status}): ${text.slice(0, 300)}`,
      );
    }
    if (res.status === 204) return undefined as T;
    const json = (await res.json()) as { data: T };
    return json.data;
  }
}
