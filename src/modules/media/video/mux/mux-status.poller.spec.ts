import { describe, expect, it, vi } from 'vitest';
import { VideoStatus } from '../../../../generated/prisma/enums';
import type { MediaFilesService } from '../../media-files.service';
import type { VideoStatusService } from '../video-status.service';
import { MuxApiError, type MuxClient, muxJobId } from './mux.client';
import { MuxStatusPoller } from './mux-status.poller';

/** A poller over fakes: one uploading and one processing video, as given. */
function setup(options: {
  upload?: Record<string, unknown> | Error;
  asset?: Record<string, unknown> | Error;
}) {
  const findMany = vi.fn((args: { where: { status: VideoStatus } }) =>
    Promise.resolve(
      args.where.status === VideoStatus.UPLOADING
        ? options.upload
          ? [{ id: 1n, providerJobId: muxJobId.upload('U1') }]
          : []
        : options.asset
          ? [{ id: 2n, providerJobId: muxJobId.asset('A2') }]
          : [],
    ),
  );
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const answer = (value: Record<string, unknown> | Error | undefined) =>
    value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  const mux = {
    enabled: true,
    getUpload: vi.fn(() => answer(options.upload)),
    getAsset: vi.fn(() => answer(options.asset)),
  };
  const status = { apply: vi.fn().mockResolvedValue(undefined) };
  const files = { removeVideos: vi.fn().mockResolvedValue(undefined) };
  const poller = new MuxStatusPoller(
    { video: { findMany, updateMany } } as never,
    mux as unknown as MuxClient,
    status as unknown as VideoStatusService,
    files as unknown as MediaFilesService,
  );
  return { poller, updateMany, status, files };
}

describe('MuxStatusPoller', () => {
  it('moves a received direct upload to processing with its asset', async () => {
    const { poller, updateMany, files } = setup({
      upload: { id: 'U1', status: 'asset_created', asset_id: 'A7' },
    });
    await poller.poll();
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 1n, status: VideoStatus.UPLOADING },
      data: { status: VideoStatus.PROCESSING, providerJobId: 'mux:A7' },
    });
    expect(files.removeVideos).not.toHaveBeenCalled();
  });

  it('leaves an upload that is still waiting for the file', async () => {
    const { poller, updateMany, files } = setup({ upload: { id: 'U1', status: 'waiting' } });
    await poller.poll();
    expect(updateMany).not.toHaveBeenCalled();
    expect(files.removeVideos).not.toHaveBeenCalled();
  });

  it.each(['timed_out', 'cancelled', 'errored'])('deletes the video of a %s upload', async (s) => {
    const { poller, files } = setup({ upload: { id: 'U1', status: s } });
    await poller.poll();
    expect(files.removeVideos).toHaveBeenCalledWith([1n]);
  });

  it('tells the caller what became of a direct upload', async () => {
    let { poller } = setup({
      upload: { id: 'U1', status: 'asset_created', asset_id: 'A7' },
    });
    await expect(poller.syncUpload(1n, muxJobId.upload('U1'))).resolves.toBe('received');
    ({ poller } = setup({ upload: { id: 'U1', status: 'waiting' } }));
    await expect(poller.syncUpload(1n, muxJobId.upload('U1'))).resolves.toBe('waiting');
    const gone = setup({ upload: new MuxApiError(404, 'not found') });
    await expect(gone.poller.syncUpload(1n, muxJobId.upload('U1'))).resolves.toBe('dropped');
    expect(gone.files.removeVideos).toHaveBeenCalledWith([1n]);
    // Mux unreachable: try again later, keep the video.
    const down = setup({ upload: new MuxApiError(0, 'unreachable') });
    await expect(down.poller.syncUpload(1n, muxJobId.upload('U1'))).resolves.toBe('waiting');
    expect(down.files.removeVideos).not.toHaveBeenCalled();
    // Not a direct upload: nothing to ask Mux.
    await expect(down.poller.syncUpload(1n, muxJobId.asset('A1'))).resolves.toBe('waiting');
  });

  it('marks a finished asset ready', async () => {
    const { poller, status } = setup({
      asset: { id: 'A2', status: 'ready', duration: 61, playback_ids: [{ id: 'P2' }] },
    });
    await poller.poll();
    expect(status.apply).toHaveBeenCalledWith(
      { videoId: 2n },
      expect.objectContaining({
        status: 'READY',
        hlsManifestKey: 'videos/2/mux/P2.m3u8',
        durationSeconds: 61,
      }),
    );
  });

  it('marks a video failed when its asset was deleted in Mux', async () => {
    const { poller, status } = setup({ asset: new MuxApiError(404, 'not found') });
    await poller.poll();
    expect(status.apply).toHaveBeenCalledWith(
      { videoId: 2n },
      expect.objectContaining({ status: 'FAILED' }),
    );
  });

  it('keeps going when Mux cannot be reached', async () => {
    const { poller, status } = setup({ asset: new MuxApiError(0, 'unreachable') });
    await expect(poller.poll()).resolves.toBeUndefined();
    expect(status.apply).not.toHaveBeenCalled();
  });
});
