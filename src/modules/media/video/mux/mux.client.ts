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
 * Minimal Mux Video client (VIDEO_PROCESSING_PROVIDER=mux): create an asset
 * from a URL Mux downloads, read and delete it, and sign playback links.
 * Plain fetch, so there is no SDK to keep up to date.
 */
@Injectable()
export class MuxClient {
  private readonly settings: AppConfig['video']['mux'];
  /** True when new uploads go to Mux (VIDEO_PROCESSING_PROVIDER=mux). */
  readonly isProvider: boolean;

  constructor(@Inject(ConfigService) config: AppConfigService) {
    const video = config.get('video', { infer: true });
    this.settings = video.mux;
    this.isProvider = video.provider === 'mux';
  }

  /** True when an access token is configured. */
  get enabled(): boolean {
    return Boolean(this.settings.tokenId && this.settings.tokenSecret);
  }

  /** True when playback links are signed (a signing key is configured). */
  get signed(): boolean {
    return this.settings.signingKey !== null;
  }

  /** Starts an asset that Mux downloads from `inputUrl`. */
  async createAsset(inputUrl: string, passthrough: string): Promise<MuxAsset> {
    return this.request<MuxAsset>('POST', '/assets', {
      input: [{ url: inputUrl }],
      playback_policy: [this.signed ? 'signed' : 'public'],
      video_quality: this.settings.videoQuality,
      passthrough,
    });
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
