import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { VideoStatus } from '../../../../generated/prisma/enums';
import { PrismaService } from '../../../../prisma/prisma.service';
import { MediaFilesService, videoStoragePrefix } from '../../media-files.service';
import { VideoStatusService } from '../video-status.service';
import { MuxApiError, MuxClient, type MuxUpload, muxJobId } from './mux.client';
import { muxAssetResult } from './mux-video-processing.provider';

/** Videos checked per run, per kind. */
const BATCH = 50;

/**
 * Asks Mux every 20 seconds how its videos are doing and applies the answer
 * (polling, not Mux webhooks: nothing to set up in the Mux dashboard, and it
 * works on a laptop as well as on the server).
 *
 * - Direct uploads (`mux-upload:<id>`, video UPLOADING): once the file has
 *   arrived the video becomes PROCESSING with its asset (`mux:<id>`); an
 *   upload that failed, was cancelled or timed out is deleted, like an
 *   expired upload to our storage.
 * - Assets (`mux:<id>`, video PROCESSING): READY or FAILED when Mux is done.
 *
 * Runs whenever Mux keys are set, so videos already with Mux finish even
 * after VIDEO_PROCESSING_PROVIDER or MUX_DIRECT_UPLOAD is switched off.
 */
@Injectable()
export class MuxStatusPoller {
  private readonly logger = new Logger(MuxStatusPoller.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mux: MuxClient,
    private readonly status: VideoStatusService,
    private readonly files: MediaFilesService,
  ) {}

  @Interval('mux-status', 20_000)
  async poll(): Promise<void> {
    if (!this.mux.enabled || this.running) return;
    this.running = true;
    try {
      const uploads = await this.prisma.video.findMany({
        where: { status: VideoStatus.UPLOADING, providerJobId: { startsWith: 'mux-upload:' } },
        select: { id: true, providerJobId: true },
        orderBy: { updatedAt: 'asc' },
        take: BATCH,
      });
      for (const video of uploads) await this.syncUpload(video.id, video.providerJobId);

      const assets = await this.prisma.video.findMany({
        where: { status: VideoStatus.PROCESSING, providerJobId: { startsWith: 'mux:' } },
        select: { id: true, providerJobId: true },
        orderBy: { updatedAt: 'asc' },
        take: BATCH,
      });
      for (const video of assets) await this.checkAsset(video.id, video.providerJobId);
    } catch (error: unknown) {
      this.logger.error({ err: error }, 'Mux status check failed');
    } finally {
      this.running = false;
    }
  }

  /**
   * Brings a direct upload up to date with Mux: `received` once Mux has the
   * file (the video is then PROCESSING with its asset), `dropped` when the
   * upload failed, was cancelled or timed out (the video is deleted),
   * `waiting` while the file is still coming. Also called by the tutor app's
   * "complete" request, so it need not wait for the next check.
   */
  async syncUpload(
    videoId: bigint,
    jobId: string | null,
  ): Promise<'waiting' | 'received' | 'dropped'> {
    const job = muxJobId.parse(jobId);
    if (job?.kind !== 'upload') return 'waiting';
    let upload: MuxUpload;
    try {
      upload = await this.mux.getUpload(job.id);
    } catch (error: unknown) {
      if (error instanceof MuxApiError && error.status === 404) {
        await this.dropUpload(videoId, 'gone');
        return 'dropped';
      }
      this.logger.warn({ err: error, videoId: videoId.toString() }, 'Could not check a Mux upload');
      return 'waiting';
    }
    if (upload.status === 'asset_created' && upload.asset_id) {
      // Only if still uploading: a repeat of this step changes nothing.
      await this.prisma.video.updateMany({
        where: { id: videoId, status: VideoStatus.UPLOADING },
        data: { status: VideoStatus.PROCESSING, providerJobId: muxJobId.asset(upload.asset_id) },
      });
      this.logger.log({ videoId: videoId.toString() }, 'Mux upload received');
      return 'received';
    }
    if (upload.status === 'waiting') return 'waiting';
    await this.dropUpload(videoId, upload.status);
    return 'dropped';
  }

  /** An upload that will never arrive: delete the video, as for an expired upload. */
  private async dropUpload(videoId: bigint, reason: string): Promise<void> {
    await this.files.removeVideos([videoId]);
    this.logger.log({ videoId: videoId.toString(), reason }, 'Mux upload dropped');
  }

  private async checkAsset(videoId: bigint, jobId: string | null): Promise<void> {
    const job = muxJobId.parse(jobId);
    if (job?.kind !== 'asset') return;
    try {
      const asset = await this.mux.getAsset(job.id);
      const result = muxAssetResult(asset, videoStoragePrefix(videoId));
      if (result.status === 'PROCESSING') return;
      await this.status.apply({ videoId }, result);
      this.logger.log({ videoId: videoId.toString(), status: result.status }, 'Mux video done');
    } catch (error: unknown) {
      if (error instanceof MuxApiError && error.status === 404) {
        await this.status.apply(
          { videoId },
          { status: 'FAILED', failureReason: 'The video was removed from Mux. Upload it again.' },
        );
        return;
      }
      this.logger.warn({ err: error, videoId: videoId.toString() }, 'Could not check a Mux video');
    }
  }
}
