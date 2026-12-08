import { Injectable, Logger } from '@nestjs/common';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { VideoStatus } from '../../../generated/prisma/enums';
import { PrismaService } from '../../../prisma/prisma.service';
import { safeOriginalFilename } from '../images/image-upload.service';
import { MediaFilesService, videoStoragePrefix } from '../media-files.service';
import type { VideoProcessingResult } from './video-processing.provider';

export type VideoRef = { videoId: bigint } | { jobId: string };

/** Max length kept from a provider's failure message. */
const FAILURE_REASON_MAX = 1000;

/**
 * Applies processing results to `videos` (T-VID-06). Idempotent, so a
 * provider may deliver the same webhook twice. A READY result must point
 * inside the video's own storage folder, so deleting the video later removes
 * everything it produced.
 */
@Injectable()
export class VideoStatusService {
  private readonly logger = new Logger(VideoStatusService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: MediaFilesService,
  ) {}

  async apply(ref: VideoRef, result: VideoProcessingResult): Promise<void> {
    const video = await this.prisma.video.findFirst({
      where: 'videoId' in ref ? { id: ref.videoId } : { providerJobId: ref.jobId },
      select: { id: true, status: true, hlsManifestKey: true, thumbnailFileId: true },
    });
    if (!video) throw AppException.notFound('Unknown video.');
    if (video.status === VideoStatus.UPLOADING) {
      throw AppException.conflict(
        ErrorCode.CONFLICT,
        'The upload of this video has not finished yet.',
      );
    }

    switch (result.status) {
      case 'PROCESSING':
        if (video.status !== VideoStatus.READY) {
          await this.prisma.video.update({
            where: { id: video.id },
            data: { status: VideoStatus.PROCESSING, failureReason: null },
          });
        }
        return;

      case 'FAILED':
        await this.prisma.video.update({
          where: { id: video.id },
          data: {
            status: VideoStatus.FAILED,
            failureReason:
              result.failureReason.slice(0, FAILURE_REASON_MAX) || 'Processing failed.',
          },
        });
        this.logger.warn({ videoId: video.id.toString() }, 'Video processing failed');
        return;

      case 'READY': {
        const prefix = videoStoragePrefix(video.id);
        const keys = [
          result.hlsManifestKey,
          ...result.renditions.map((rendition) => rendition.playlistKey),
          ...(result.thumbnailKey ? [result.thumbnailKey] : []),
        ];
        if (keys.some((key) => !key.startsWith(prefix) || key.includes('..'))) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            `Output must be stored under "${prefix}".`,
          );
        }
        if (!Number.isInteger(result.durationSeconds) || result.durationSeconds <= 0) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            'durationSeconds must be a positive integer.',
          );
        }
        const previousThumbnail = await this.prisma.$transaction(async (tx) => {
          let thumbnailFileId: bigint | null = video.thumbnailFileId;
          if (result.thumbnailKey) {
            const existing = await tx.mediaFile.findUnique({
              where: { storageKey: result.thumbnailKey },
              select: { id: true },
            });
            thumbnailFileId =
              existing?.id ??
              (
                await tx.mediaFile.create({
                  data: {
                    storageKey: result.thumbnailKey,
                    originalFilename: safeOriginalFilename(result.thumbnailKey),
                    mimeType: result.thumbnailKey.endsWith('.png') ? 'image/png' : 'image/jpeg',
                    sizeBytes: 1n,
                  },
                  select: { id: true },
                })
              ).id;
          }
          await tx.videoRendition.deleteMany({ where: { videoId: video.id } });
          if (result.renditions.length > 0) {
            await tx.videoRendition.createMany({
              data: result.renditions.map((rendition) => ({ videoId: video.id, ...rendition })),
            });
          }
          await tx.video.update({
            where: { id: video.id },
            data: {
              status: VideoStatus.READY,
              failureReason: null,
              hlsManifestKey: result.hlsManifestKey,
              durationSeconds: result.durationSeconds,
              thumbnailFileId,
            },
          });
          return thumbnailFileId !== video.thumbnailFileId ? video.thumbnailFileId : null;
        });
        if (previousThumbnail !== null) await this.files.removeUnreferenced([previousThumbnail]);
        return;
      }
    }
  }
}
