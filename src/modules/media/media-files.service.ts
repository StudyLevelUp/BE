import { posix } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { UploadStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from './storage/storage.service';
import { MuxClient } from './video/mux/mux.client';
import { muxPlaybackId } from './video/mux/mux-video-processing.provider';

/** Folder that holds everything stored for one video (source, HLS output, thumbnail). */
export function videoStoragePrefix(videoId: bigint): string {
  return `videos/${videoId.toString()}/`;
}

/**
 * Deletes stored files once nothing uses them any more. A file can be shared
 * (a duplicated course reuses its thumbnail, attachments and question
 * images, DESIGN A40), so a row is deleted only when no table references it,
 * checked and deleted in one statement. Always called after the database
 * change has committed; never throws, because a leftover object is better
 * than a failed request.
 */
@Injectable()
export class MediaFilesService {
  private readonly logger = new Logger(MediaFilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly mux: MuxClient,
  ) {}

  /** Streamed by Mux, or still with Mux (no output yet) while Mux is the provider. */
  private isMuxVideo(video: { hlsManifestKey: string | null }): boolean {
    return video.hlsManifestKey === null
      ? this.mux.isProvider
      : muxPlaybackId(video.hlsManifestKey) !== null;
  }

  async removeUnreferenced(fileIds: readonly bigint[]): Promise<void> {
    const ids = [...new Set(fileIds)];
    if (ids.length === 0) return;
    try {
      const deleted = await this.prisma.$queryRaw<{ storage_key: string }[]>`
        DELETE FROM media_files f
        WHERE f.file_id IN (${Prisma.join(ids)})
          AND NOT EXISTS (SELECT 1 FROM videos v WHERE v.source_file_id = f.file_id OR v.thumbnail_file_id = f.file_id)
          AND NOT EXISTS (SELECT 1 FROM student_profiles p WHERE p.photo_file_id = f.file_id)
          AND NOT EXISTS (SELECT 1 FROM tutor_profiles p WHERE p.photo_file_id = f.file_id)
          AND NOT EXISTS (SELECT 1 FROM qualification_documents d WHERE d.file_id = f.file_id)
          AND NOT EXISTS (SELECT 1 FROM courses c WHERE c.thumbnail_file_id = f.file_id OR c.question_document_file_id = f.file_id)
          AND NOT EXISTS (SELECT 1 FROM motivational_content m WHERE m.image_file_id = f.file_id)
          AND NOT EXISTS (SELECT 1 FROM lesson_attachments a WHERE a.file_id = f.file_id)
          AND NOT EXISTS (SELECT 1 FROM past_paper_questions q WHERE q.image_file_id = f.file_id)
          AND NOT EXISTS (SELECT 1 FROM quiz_questions q WHERE q.image_file_id = f.file_id)
          AND NOT EXISTS (SELECT 1 FROM quiz_options o WHERE o.image_file_id = f.file_id)
        RETURNING f.storage_key`;
      await this.storage.deleteObjects(deleted.map((row) => row.storage_key));
    } catch (error: unknown) {
      this.logger.warn({ err: error }, 'Could not delete unused files');
    }
  }

  /**
   * Deletes videos that are no longer attached anywhere, with their storage
   * (source upload, HLS renditions, thumbnail) and any unfinished uploads.
   */
  async removeVideos(videoIds: readonly bigint[]): Promise<void> {
    const ids = [...new Set(videoIds)];
    if (ids.length === 0) return;
    try {
      const videos = await this.prisma.video.findMany({
        where: { id: { in: ids }, lesson: { is: null }, previewForCourse: { is: null } },
        select: {
          id: true,
          hlsManifestKey: true,
          providerJobId: true,
          sourceFileId: true,
          thumbnailFileId: true,
          uploadSessions: {
            where: { status: UploadStatus.PENDING },
            select: { storageKey: true, s3UploadId: true },
          },
        },
      });
      if (videos.length === 0) return;
      await this.prisma.video.deleteMany({
        where: {
          id: { in: videos.map((video) => video.id) },
          lesson: { is: null },
          previewForCourse: { is: null },
        },
      });
      for (const video of videos) {
        for (const upload of video.uploadSessions) {
          await this.storage.abortMultipartUpload(upload.storageKey, upload.s3UploadId);
        }
        const prefix = videoStoragePrefix(video.id);
        await this.storage.deletePrefix(prefix);
        // Output a provider wrote outside the video's folder (at least two levels deep).
        const outputDir = video.hlsManifestKey ? `${posix.dirname(video.hlsManifestKey)}/` : null;
        if (outputDir && !outputDir.startsWith(prefix) && outputDir.split('/').length > 3) {
          await this.storage.deletePrefix(outputDir);
        }
        // A video Mux processed (or is processing) also has an asset there.
        if (video.providerJobId && this.mux.enabled && this.isMuxVideo(video)) {
          await this.mux.deleteAsset(video.providerJobId).catch((error: unknown) => {
            this.logger.warn(
              { err: error, videoId: video.id.toString() },
              'Could not delete a Mux asset',
            );
          });
        }
      }
      await this.removeUnreferenced(
        videos
          .flatMap((video) => [video.sourceFileId, video.thumbnailFileId])
          .filter((id) => id !== null),
      );
    } catch (error: unknown) {
      this.logger.warn({ err: error }, 'Could not delete unused videos');
    }
  }
}
