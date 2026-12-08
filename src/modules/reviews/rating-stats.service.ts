import { Injectable } from '@nestjs/common';
import type { PrismaTx } from '../../prisma/prisma.client';

/**
 * Keeps `course_rating_stats` (the catalogue's rating summary) in step with
 * `course_reviews`. Call inside the transaction that changes a review: the
 * stats row is locked, then rebuilt from the visible reviews, so concurrent
 * reviews of one course cannot lose updates and the numbers never drift.
 * Used by student reviews now and by back-office moderation (hide/unhide).
 */
@Injectable()
export class RatingStatsService {
  async recompute(courseId: bigint, tx: PrismaTx): Promise<void> {
    await tx.$executeRaw`
      INSERT INTO course_rating_stats (course_id) VALUES (${courseId})
      ON CONFLICT (course_id) DO NOTHING`;
    await tx.$queryRaw`SELECT 1 FROM course_rating_stats WHERE course_id = ${courseId} FOR UPDATE`;

    const rows = await tx.$queryRaw<{ rating: number; count: bigint }[]>`
      SELECT r.rating::int AS rating, count(*) AS count
      FROM course_reviews r
      JOIN enrolments e ON e.enrolment_id = r.enrolment_id
      WHERE e.course_id = ${courseId} AND r.hidden_at IS NULL
      GROUP BY r.rating`;

    const stars = [0, 0, 0, 0, 0];
    for (const row of rows) stars[row.rating - 1] = Number(row.count);
    const ratingCount = stars.reduce((sum, n) => sum + n, 0);
    const ratingSum = stars.reduce((sum, n, i) => sum + n * (i + 1), 0);
    const averageRating = ratingCount === 0 ? 0 : Math.round((ratingSum / ratingCount) * 100) / 100;

    await tx.courseRatingStats.update({
      where: { courseId },
      data: {
        ratingCount,
        ratingSum,
        averageRating,
        star1Count: stars[0] ?? 0,
        star2Count: stars[1] ?? 0,
        star3Count: stars[2] ?? 0,
        star4Count: stars[3] ?? 0,
        star5Count: stars[4] ?? 0,
      },
    });
  }
}
