import { Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto } from '../../common/serialization/serialization';
import { VideoStatus } from '../../generated/prisma/enums';
import type { PrismaTx } from '../../prisma/prisma.client';
import { isUniqueViolation } from '../../prisma/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { assertSyllabusSubunit } from '../curriculum/syllabus-tags';
import { syllabusSubunitLabelSelect } from '../subjects/syllabus-labels';
import { type CreateChapterDto, type UpdateChapterDto, VideoChaptersDto } from './dto/chapter.dto';

/** At most this many chapter marks per video. */
const MAX_CHAPTERS = 100;

interface VideoFacts {
  status: VideoStatus;
  durationSeconds: number | null;
  /** Course of the lesson (or preview) the video belongs to, if any. */
  courseId: bigint | null;
}

function timeTaken(): AppException {
  return AppException.conflict(
    ErrorCode.CHAPTER_TIME_TAKEN,
    'Another chapter already starts at this time. Choose a different start time.',
  );
}

/**
 * Video chapters (T-VID-04, T-VID-05): time marks with a title and an
 * optional syllabus tag. Start times are unique per video and must fall
 * inside the processed video. Every change returns all chapters of the
 * video in time order.
 */
@Injectable()
export class ChaptersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(videoId: bigint, db: PrismaTx = this.prisma): Promise<VideoChaptersDto> {
    const video = await db.video.findUniqueOrThrow({
      where: { id: videoId },
      select: {
        id: true,
        status: true,
        durationSeconds: true,
        chapters: {
          orderBy: { startSeconds: 'asc' },
          select: {
            id: true,
            videoId: true,
            startSeconds: true,
            title: true,
            syllabusSubunit: { select: syllabusSubunitLabelSelect },
            pastPaperQuestion: { select: { id: true } },
          },
        },
      },
    });
    return toDto(VideoChaptersDto, {
      videoId: video.id,
      // The duration is provisional until processing has finished.
      durationSeconds: video.status === VideoStatus.READY ? video.durationSeconds : null,
      chapters: video.chapters.map(({ pastPaperQuestion, ...chapter }) => ({
        ...chapter,
        pastPaperQuestionId: pastPaperQuestion?.id ?? null,
      })),
    });
  }

  async create(videoId: bigint, dto: CreateChapterDto): Promise<VideoChaptersDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const video = await this.videoFacts(tx, videoId);
        this.assertWithinVideo(video, dto.startSeconds);
        if ((await tx.videoChapter.count({ where: { videoId } })) >= MAX_CHAPTERS) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            `A video can have at most ${MAX_CHAPTERS} chapters.`,
          );
        }
        const syllabusSubunitId = dto.syllabusSubunitId ?? null;
        if (syllabusSubunitId !== null) await this.assertTag(tx, video, syllabusSubunitId);
        await tx.videoChapter.create({
          data: { videoId, startSeconds: dto.startSeconds, title: dto.title, syllabusSubunitId },
        });
        return this.list(videoId, tx);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw timeTaken();
      throw error;
    }
  }

  async update(chapterId: bigint, dto: UpdateChapterDto): Promise<VideoChaptersDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { videoId } = await tx.videoChapter.findUniqueOrThrow({
          where: { id: chapterId },
          select: { videoId: true },
        });
        const video = await this.videoFacts(tx, videoId);
        if (dto.startSeconds !== undefined) this.assertWithinVideo(video, dto.startSeconds);
        if (dto.syllabusSubunitId !== undefined && dto.syllabusSubunitId !== null) {
          await this.assertTag(tx, video, dto.syllabusSubunitId);
        }
        await tx.videoChapter.update({
          where: { id: chapterId },
          data: {
            ...(dto.startSeconds !== undefined ? { startSeconds: dto.startSeconds } : {}),
            ...(dto.title !== undefined ? { title: dto.title } : {}),
            ...(dto.syllabusSubunitId !== undefined
              ? { syllabusSubunitId: dto.syllabusSubunitId }
              : {}),
          },
        });
        return this.list(videoId, tx);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw timeTaken();
      throw error;
    }
  }

  /** A linked past-paper question keeps existing; its link is cleared (ON DELETE SET NULL). */
  async remove(chapterId: bigint): Promise<VideoChaptersDto> {
    return this.prisma.$transaction(async (tx) => {
      const chapter = await tx.videoChapter.delete({
        where: { id: chapterId },
        select: { videoId: true },
      });
      return this.list(chapter.videoId, tx);
    });
  }

  private async videoFacts(tx: PrismaTx, videoId: bigint): Promise<VideoFacts> {
    const video = await tx.video.findUniqueOrThrow({
      where: { id: videoId },
      select: {
        status: true,
        durationSeconds: true,
        lesson: { select: { subunit: { select: { unit: { select: { courseId: true } } } } } },
        previewForCourse: { select: { id: true } },
      },
    });
    return {
      status: video.status,
      durationSeconds: video.durationSeconds,
      courseId: video.lesson?.subunit.unit.courseId ?? video.previewForCourse?.id ?? null,
    };
  }

  /** T-VID-05: chapters need the real duration, known once processing is done. */
  private assertWithinVideo(video: VideoFacts, startSeconds: number): void {
    if (video.status !== VideoStatus.READY || video.durationSeconds === null) {
      throw AppException.conflict(
        ErrorCode.VIDEO_NOT_READY,
        'Chapters can be added once the video has finished processing.',
      );
    }
    if (startSeconds >= video.durationSeconds) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'A chapter must start before the end of the video.',
        [
          {
            field: 'startSeconds',
            messages: [`Must be less than the video length (${video.durationSeconds} seconds).`],
          },
        ],
      );
    }
  }

  /** Syllabus tags come from the course's subject, so the video must belong to a course. */
  private async assertTag(
    tx: PrismaTx,
    video: VideoFacts,
    syllabusSubunitId: number,
  ): Promise<void> {
    if (video.courseId === null) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Attach the video to a lesson before tagging chapters with syllabus topics.',
        [{ field: 'syllabusSubunitId', messages: ['The video is not part of a course yet.'] }],
      );
    }
    await assertSyllabusSubunit(tx, video.courseId, syllabusSubunitId);
  }
}
