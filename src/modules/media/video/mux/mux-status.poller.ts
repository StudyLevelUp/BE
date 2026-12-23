import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { AppConfigService } from '../../../../config/config.module';
import { VideoStatus } from '../../../../generated/prisma/enums';
import { PrismaService } from '../../../../prisma/prisma.service';
import { videoStoragePrefix } from '../../media-files.service';
import { VideoStatusService } from '../video-status.service';
import { MuxApiError, MuxClient } from './mux.client';
import { muxAssetResult } from './mux-video-processing.provider';

/** Videos checked per run. */
const BATCH = 50;

/**
 * Asks Mux how the videos it is processing are doing, every 20 seconds, and
 * applies the answer. Polling rather than Mux webhooks: nothing to set up
 * in the Mux dashboard, and it works on a laptop as well as on the server.
 * Does nothing unless VIDEO_PROCESSING_PROVIDER=mux.
 */
@Injectable()
export class MuxStatusPoller {
  private readonly logger = new Logger(MuxStatusPoller.name);
  private readonly active: boolean;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mux: MuxClient,
    private readonly status: VideoStatusService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.active = config.get('video', { infer: true }).provider === 'mux';
  }

  @Interval('mux-status', 20_000)
  async poll(): Promise<void> {
    if (!this.active || this.running) return;
    this.running = true;
    try {
      const videos = await this.prisma.video.findMany({
        where: { status: VideoStatus.PROCESSING, providerJobId: { not: null } },
        select: { id: true, providerJobId: true },
        orderBy: { updatedAt: 'asc' },
        take: BATCH,
      });
      for (const video of videos) {
        if (video.providerJobId) await this.check(video.id, video.providerJobId);
      }
    } catch (error: unknown) {
      this.logger.error({ err: error }, 'Mux status check failed');
    } finally {
      this.running = false;
    }
  }

  private async check(videoId: bigint, assetId: string): Promise<void> {
    try {
      const asset = await this.mux.getAsset(assetId);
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
