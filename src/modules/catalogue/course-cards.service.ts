import { Injectable } from '@nestjs/common';
import { decimalToNumber, toDto } from '../../common/serialization/serialization';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MediaUrlService } from '../media/media-url.service';
import { CourseCardDto } from './dto/course-card.dto';

/** Columns a course card needs; spread into a Prisma `select`. */
export const courseCardSelect = {
  id: true,
  slug: true,
  title: true,
  shortDescription: true,
  medium: true,
  targetExamYear: true,
  publishedAt: true,
  thumbnailFile: { select: { storageKey: true } },
  subject: { select: { id: true, code: true, nameSi: true, nameEn: true, stream: true } },
  tutor: {
    select: { id: true, displayName: true, photoFile: { select: { storageKey: true } } },
  },
  ratingStats: { select: { averageRating: true, ratingCount: true } },
} satisfies Prisma.CourseSelect;

export type CourseCardRow = Prisma.CourseGetPayload<{ select: typeof courseCardSelect }>;

export interface LessonMetrics {
  lessonCount: number;
  totalDurationSeconds: number;
}

const NO_LESSONS: LessonMetrics = { lessonCount: 0, totalDurationSeconds: 0 };

/** Builds course cards (S-CAT-01) for the catalogue, tutor profiles and dashboards. */
@Injectable()
export class CourseCardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mediaUrls: MediaUrlService,
  ) {}

  /**
   * Ready-lesson count and total ready-video duration per course, in one
   * aggregate query (Prisma cannot count through three relation levels).
   */
  async lessonMetrics(courseIds: readonly bigint[]): Promise<Map<bigint, LessonMetrics>> {
    const metrics = new Map<bigint, LessonMetrics>();
    if (courseIds.length === 0) return metrics;
    const rows = await this.prisma.$queryRaw<
      { courseId: bigint; lessonCount: number; durationSeconds: number }[]
    >`
      SELECT u.course_id AS "courseId",
             COUNT(l.lesson_id)::int AS "lessonCount",
             COALESCE(SUM(v.duration_seconds), 0)::int AS "durationSeconds"
      FROM course_units u
      JOIN course_subunits s ON s.unit_id = u.unit_id
      JOIN lessons l ON l.subunit_id = s.subunit_id AND l.visibility = 'ready'
      LEFT JOIN videos v ON v.video_id = l.video_id AND v.status = 'ready'
      WHERE u.course_id IN (${Prisma.join([...courseIds])})
      GROUP BY u.course_id`;
    for (const row of rows) {
      metrics.set(row.courseId, {
        lessonCount: row.lessonCount,
        totalDurationSeconds: row.durationSeconds,
      });
    }
    return metrics;
  }

  /** Cards in the order of `rows`. */
  async toCards(rows: readonly CourseCardRow[]): Promise<CourseCardDto[]> {
    const metrics = await this.lessonMetrics(rows.map((row) => row.id));
    return Promise.all(
      rows.map(async (row) => {
        const lessons = metrics.get(row.id) ?? NO_LESSONS;
        return toDto(CourseCardDto, {
          id: row.id,
          slug: row.slug,
          title: row.title,
          shortDescription: row.shortDescription,
          thumbnailUrl: await this.mediaUrls.publicImageUrl(row.thumbnailFile),
          medium: row.medium,
          targetExamYear: row.targetExamYear,
          publishedAt: row.publishedAt,
          subject: row.subject,
          tutor: {
            id: row.tutor.id,
            displayName: row.tutor.displayName,
            photoUrl: await this.mediaUrls.publicImageUrl(row.tutor.photoFile),
          },
          averageRating: decimalToNumber(row.ratingStats?.averageRating) ?? 0,
          ratingCount: row.ratingStats?.ratingCount ?? 0,
          lessonCount: lessons.lessonCount,
          totalDurationSeconds: lessons.totalDurationSeconds,
        });
      }),
    );
  }
}
