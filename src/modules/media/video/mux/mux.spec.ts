import { createVerify, generateKeyPairSync } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoQuality } from '../../../../generated/prisma/enums';
import { MuxApiError, MuxClient, muxJobId } from './mux.client';
import { muxAssetResult, muxManifestKey, muxPlaybackId } from './mux-video-processing.provider';

const PREFIX = 'videos/42/';

function client(options: { signed?: boolean; directUpload?: boolean } = {}): {
  mux: MuxClient;
  publicKey: string;
} {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const video = {
    mux: {
      tokenId: 'token-id',
      tokenSecret: 'token-secret',
      signingKey: options.signed
        ? { id: 'key-1', privateKeyPem: privateKey.export({ type: 'pkcs1', format: 'pem' }) }
        : null,
      videoQuality: 'basic',
      directUpload: options.directUpload ?? false,
    },
  };
  const config = { get: () => video } as unknown as ConfigService;
  return {
    mux: new MuxClient(config as never),
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

function decode(part: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('muxAssetResult', () => {
  it('is still processing while Mux prepares the asset', () => {
    expect(muxAssetResult({ id: 'a', status: 'preparing' }, PREFIX)).toEqual({
      status: 'PROCESSING',
    });
  });

  it('is ready with a manifest key inside the video folder naming the playback id', () => {
    const result = muxAssetResult(
      {
        id: 'a',
        status: 'ready',
        duration: 754.6,
        resolution_tier: '720p',
        playback_ids: [{ id: 'PlayBack123', policy: 'signed' }],
      },
      PREFIX,
    );
    expect(result).toEqual({
      status: 'READY',
      hlsManifestKey: 'videos/42/mux/PlayBack123.m3u8',
      durationSeconds: 755,
      renditions: [
        { quality: VideoQuality.Q360P, bitrateKbps: 800, playlistKey: 'videos/42/mux/360p.m3u8' },
        { quality: VideoQuality.Q720P, bitrateKbps: 2500, playlistKey: 'videos/42/mux/720p.m3u8' },
      ],
      thumbnailKey: null,
    });
  });

  it('fails with the reason Mux gives', () => {
    expect(
      muxAssetResult(
        { id: 'a', status: 'errored', errors: { type: 'invalid_input', messages: ['Bad file'] } },
        PREFIX,
      ),
    ).toEqual({ status: 'FAILED', failureReason: 'Bad file' });
  });
});

describe('muxPlaybackId', () => {
  it('reads the playback id back from the manifest key', () => {
    expect(muxPlaybackId(muxManifestKey(PREFIX, 'Abc123'))).toBe('Abc123');
  });

  it('is null for videos this API stores itself', () => {
    expect(muxPlaybackId('videos/42/hls/master.m3u8')).toBeNull();
    expect(muxPlaybackId(null)).toBeNull();
  });
});

describe('MuxClient', () => {
  it('gives public links when no signing key is set', () => {
    const { mux } = client();
    expect(mux.streamUrl('Abc', 600)).toBe('https://stream.mux.com/Abc.m3u8');
    expect(mux.thumbnailUrl('Abc', 600)).toBe('https://image.mux.com/Abc/thumbnail.jpg');
  });

  it('signs links that Mux can verify with the signing key', () => {
    const { mux, publicKey } = client({ signed: true });
    const url = new URL(mux.streamUrl('Abc', 600));
    const token = url.searchParams.get('token') ?? '';
    const [header = '', payload = '', signature = ''] = token.split('.');
    expect(decode(header)).toMatchObject({ alg: 'RS256', kid: 'key-1' });
    const claims = decode(payload);
    expect(claims).toMatchObject({ sub: 'Abc', aud: 'v' });
    const now = Math.floor(Date.now() / 1000);
    expect(claims.exp).toBeGreaterThan(now + 590);
    expect(claims.exp).toBeLessThanOrEqual(now + 600);
    const valid = createVerify('RSA-SHA256')
      .update(`${header}.${payload}`)
      .verify(publicKey, Buffer.from(signature, 'base64url'));
    expect(valid).toBe(true);
    const thumb = new URL(mux.thumbnailUrl('Abc', 600)).searchParams.get('token') ?? '';
    expect(decode(thumb.split('.')[1] ?? '')).toMatchObject({ aud: 't' });
  });

  it('creates a signed-policy asset from the source URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { id: 'asset-1', status: 'preparing' } }), {
        status: 201,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { mux } = client({ signed: true });
    await expect(mux.createAsset('https://storage/source.mp4', 'video:42')).resolves.toEqual({
      id: 'asset-1',
      status: 'preparing',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.mux.com/video/v1/assets');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('token-id:token-secret').toString('base64')}`,
    );
    expect(JSON.parse(init.body as string)).toEqual({
      input: [{ url: 'https://storage/source.mp4' }],
      playback_policy: ['signed'],
      video_quality: 'basic',
      passthrough: 'video:42',
    });
  });

  it('reports a failed call with its status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"error":"unauthorized"}', { status: 401 })),
    );
    const { mux } = client();
    await expect(mux.getAsset('asset-1')).rejects.toMatchObject({
      name: 'MuxApiError',
      status: 401,
    });
  });

  it('treats deleting an asset that is already gone as done', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })));
    const { mux } = client();
    await expect(mux.deleteAsset('gone')).resolves.toBeUndefined();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 500 })));
    await expect(mux.deleteAsset('broken')).rejects.toBeInstanceOf(MuxApiError);
  });

  it('offers direct upload only when switched on', () => {
    expect(client().mux.directUpload).toBe(false);
    expect(client({ directUpload: true }).mux.directUpload).toBe(true);
  });
});

describe('muxJobId', () => {
  it('labels and reads back assets and uploads', () => {
    expect(muxJobId.parse(muxJobId.asset('A1'))).toEqual({ kind: 'asset', id: 'A1' });
    expect(muxJobId.parse(muxJobId.upload('U1'))).toEqual({ kind: 'upload', id: 'U1' });
  });

  it('ignores job ids of other pipelines', () => {
    expect(muxJobId.parse('mediaconvert-123')).toBeNull();
    expect(muxJobId.parse(null)).toBeNull();
  });
});

describe('MuxClient direct uploads', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify({ data: body }), { status });

  it('opens an upload for the tutor app origin with the asset settings', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json({ id: 'U1', url: 'https://upload.mux/U1', status: 'waiting' }, 201));
    vi.stubGlobal('fetch', fetchMock);
    const { mux } = client({ directUpload: true });
    await expect(mux.createUpload('https://tutor.example', 3600, 'video:7')).resolves.toMatchObject(
      { id: 'U1', url: 'https://upload.mux/U1' },
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.mux.com/video/v1/uploads');
    expect(JSON.parse(init.body as string)).toEqual({
      cors_origin: 'https://tutor.example',
      timeout: 3600,
      new_asset_settings: {
        playback_policy: ['public'],
        video_quality: 'basic',
        passthrough: 'video:7',
      },
    });
  });

  it('deletes the asset of a finished upload, and cancels an open one', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ id: 'U1', status: 'asset_created', asset_id: 'A9' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(json({ id: 'U2', status: 'waiting' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const { mux } = client();
    await mux.deleteJob(muxJobId.upload('U1'));
    await mux.deleteJob(muxJobId.upload('U2'));
    const calls = (fetchMock.mock.calls as [string, RequestInit][]).map(
      ([url, init]) => `${init.method ?? ''} ${url}`,
    );
    expect(calls).toEqual([
      'GET https://api.mux.com/video/v1/uploads/U1',
      'DELETE https://api.mux.com/video/v1/assets/A9',
      'GET https://api.mux.com/video/v1/uploads/U2',
      'PUT https://api.mux.com/video/v1/uploads/U2/cancel',
    ]);
  });

  it('treats cancelling an upload that is no longer open as done', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 400 })));
    const { mux } = client();
    await expect(mux.cancelUpload('U1')).resolves.toBeUndefined();
  });
});
