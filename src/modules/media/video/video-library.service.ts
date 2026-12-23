import { Injectable } from '@nestjs/common';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { toDto } from '../../../common/serialization/serialization';
import { Prisma } from '../../../generated/prisma/client';
import { VideoStatus } from '../../../generated/prisma/enums';
import type { PrismaTx } from '../../../prisma/prisma.client';
import { PrismaService } from '../../../prisma/prisma.service';
import { VideoStatusDto } from '../dto/video.dto';
import { MediaFilesService } from '../media-files.service';
import { MediaUrlService } from '../media-url.service';
import { MuxClient } from './mux/mux.client';
import { muxPlaybackId } from './mux/mux-video-processing.provider';
import type { PlaybackDto } from '../dto/playback.dto';
import {
  PlaybackService,
  playableVideoSelect,
  videoQualityLabel,
} from '../playback/playback.service';

const statusSelect = {
  id: true,
  status: true,
  hlsManifestKey: true,
  failureReason: true,
  durationSeconds: true,
  updatedAt: true,
  renditions: { select: { quality: true }, orderBy: { bitrateKbps: 'asc' } },
  thumbnailFile: { select: { storageKey: true } },
  sourceFile: { select: { originalFilename: true } },
  uploadSessions: {
    select: { originalFilename: true },
    orderBy: { createdAt: 'desc' },
    take: 1,
  },
} satisfies Prisma.VideoSelect;

/** A Mux poster link in a status answer lasts as long as our signed file links. */
const THUMBNAIL_TTL_SECONDS = 3600;

type VideoStatusRow = Prisma.VideoGetPayload<{ select: typeof statusSelect }>;

/**
 * Videos as the tutor manages them: processing status (T-VID-06/09) and
 * attaching an uploaded video to a lesson or as the course preview
 * (T-CRS-05). A video belongs to one place (unique in the schema); replacing
 * or removing it deletes the old video and its storage (DESIGN A39).
 */
@Injectable()
export class VideoLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: MediaFilesService,
    private readonly mediaUrls: MediaUrlService,
    private readonly playback: PlaybackService,
    private readonly mux: MuxClient,
  ) {}

  /** T-VID-04: the tutor watches their own processed video, e.g. to place chapter marks. */
  async tutorPlayback(videoId: bigint): Promise<PlaybackDto> {
    const video = await this.prisma.video.findUniqueOrThrow({
      where: { id: videoId },
      select: playableVideoSelect,
    });
    return this.playback.createPlayback(video);
  }

  async status(videoId: bigint, db: PrismaTx = this.prisma): Promise<VideoStatusDto> {
    const video = await db.video.findUniqueOrThrow({
      where: { id: videoId },
      select: statusSelect,
    });
    return this.toStatusDto(video);
  }

  /** Status DTO, or null when there is no video. */
  async statusOrNull(
    videoId: bigint | null,
    db: PrismaTx = this.prisma,
  ): Promise<VideoStatusDto | null> {
    return videoId === null ? null : this.status(videoId, db);
  }

  async attachToLesson(
    lessonId: bigint,
    tutorId: bigint,
    videoId: bigint,
  ): Promise<VideoStatusDto> {
    const previous = await this.attach(tutorId, videoId, { lessonId }, async (tx) => {
      const lesson = await tx.lesson.findUniqueOrThrow({
        where: { id: lessonId },
        select: { videoId: true },
      });
      if (lesson.videoId === videoId) return null;
      await tx.lesson.update({ where: { id: lessonId }, data: { videoId } });
      return lesson.videoId;
    });
    if (previous !== null) await this.files.removeVideos([previous]);
    return this.status(videoId);
  }

  async detachFromLesson(lessonId: bigint): Promise<void> {
    const lesson = await this.prisma.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      select: { videoId: true },
    });
    if (lesson.videoId === null) return;
    await this.prisma.lesson.update({ where: { id: lessonId }, data: { videoId: null } });
    await this.files.removeVideos([lesson.videoId]);
  }

  async attachPreview(courseId: bigint, tutorId: bigint, videoId: bigint): Promise<VideoStatusDto> {
    const previous = await this.attach(tutorId, videoId, { courseId }, async (tx) => {
      const course = await tx.course.findUniqueOrThrow({
        where: { id: courseId },
        select: { previewVideoId: true },
      });
      if (course.previewVideoId === videoId) return null;
      await tx.course.update({ where: { id: courseId }, data: { previewVideoId: videoId } });
      return course.previewVideoId;
    });
    if (previous !== null) await this.files.removeVideos([previous]);
    return this.status(videoId);
  }

  async detachPreview(courseId: bigint): Promise<void> {
    const course = await this.prisma.course.findUniqueOrThrow({
      where: { id: courseId },
      select: { previewVideoId: true },
    });
    if (course.previewVideoId === null) return;
    await this.prisma.course.update({ where: { id: courseId }, data: { previewVideoId: null } });
    await this.files.removeVideos([course.previewVideoId]);
  }

  /** A tutor's own, unattached, not-failed video; then `link` inside a transaction. */
  private async attach(
    tutorId: bigint,
    videoId: bigint,
    target: { lessonId: bigint } | { courseId: bigint },
    link: (tx: PrismaTx) => Promise<bigint | null>,
  ): Promise<bigint | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const video = await tx.video.findFirst({
          where: { id: videoId, uploadedById: tutorId },
          select: {
            status: true,
            lesson: { select: { id: true } },
            previewForCourse: { select: { id: true } },
          },
        });
        if (!video) throw AppException.notFound('We could not find that video.');
        if (video.status === VideoStatus.FAILED || video.status === VideoStatus.UPLOADING) {
          throw AppException.conflict(
            ErrorCode.VIDEO_NOT_READY,
            video.status === VideoStatus.FAILED
              ? 'This video could not be processed. Upload it again.'
              : 'Finish uploading the video first.',
          );
        }
        const attachedHere =
          'lessonId' in target
            ? video.lesson?.id === target.lessonId
            : video.previewForCourse?.id === target.courseId;
        if ((video.lesson || video.previewForCourse) && !attachedHere) throw this.inUse();
        return link(tx);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw this.inUse();
      }
      throw error;
    }
  }

  private inUse(): AppException {
    return AppException.conflict(
      ErrorCode.VIDEO_IN_USE,
      'This video is already used by another lesson or course. Upload it again to use it here.',
    );
  }

  /** Our stored poster, or Mux's for a video Mux streams. */
  private async thumbnailUrl(video: VideoStatusRow): Promise<string | null> {
    const muxId = muxPlaybackId(video.hlsManifestKey);
    if (!video.thumbnailFile && muxId) return this.mux.thumbnailUrl(muxId, THUMBNAIL_TTL_SECONDS);
    return this.mediaUrls.viewUrl(video.thumbnailFile);
  }

  private async toStatusDto(video: VideoStatusRow): Promise<VideoStatusDto> {
    return toDto(VideoStatusDto, {
      id: video.id,
      status: video.status,
      failureReason: video.failureReason,
      durationSeconds: video.status === VideoStatus.READY ? video.durationSeconds : null,
      qualities: video.renditions.map((rendition) => videoQualityLabel(rendition.quality)),
      thumbnailUrl: await this.thumbnailUrl(video),
      fileName:
        video.sourceFile?.originalFilename ?? video.uploadSessions[0]?.originalFilename ?? null,
      updatedAt: video.updatedAt,
    });
  }
}
