import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { studentVisibleLessonWhere } from '../../common/authorization/visibility';
import { PrismaService } from '../../prisma/prisma.service';
import { buildSearchText } from './search-text';

/** Courses rebuilt per database round trip. */
const BATCH = 200;

/**
 * Keeps `courses.search_text` (fuzzy and Singlish search, S-CAT-03) in step
 * with what a course says: title, descriptions, subject names, tutor name and
 * outline titles. Rebuilt at start-up and every few minutes, so a change shows
 * in fuzzy and Singlish search within minutes; exact matches use the live
 * tables and show at once.
 */
@Injectable()
export class CourseSearchIndexService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CourseSearchIndexService.name);
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    // In the background: start-up does not wait for it.
    void this.rebuildAll();
  }

  @Cron(CronExpression.EVERY_5_MINUTES, { name: 'course-search-index' })
  async rebuildAll(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      let cursor: bigint | undefined;
      let changed = 0;
      for (;;) {
        const ids = await this.prisma.course.findMany({
          select: { id: true },
          orderBy: { id: 'asc' },
          take: BATCH,
          ...(cursor === undefined ? {} : { cursor: { id: cursor }, skip: 1 }),
        });
        if (ids.length === 0) break;
        changed += await this.rebuild(ids.map((row) => row.id));
        cursor = ids.at(-1)?.id;
      }
      if (changed > 0) this.logger.log({ changed }, 'Course search text rebuilt');
    } catch (error) {
      this.logger.error({ err: error }, 'Course search text rebuild failed');
    } finally {
      this.running = false;
    }
  }

  /** Rebuilds the search text of these courses; returns how many changed. */
  async rebuild(courseIds: bigint[]): Promise<number> {
    const courses = await this.prisma.course.findMany({
      where: { id: { in: courseIds } },
      select: {
        id: true,
        title: true,
        shortDescription: true,
        fullDescription: true,
        targetExamYear: true,
        searchText: true,
        subject: { select: { nameEn: true, nameSi: true } },
        tutor: { select: { displayName: true } },
        learningOutcomes: { select: { outcomeText: true } },
        units: {
          select: {
            title: true,
            syllabusUnit: { select: { titleSi: true, titleEn: true } },
            subunits: {
              select: {
                title: true,
                syllabusSubunit: { select: { titleSi: true, titleEn: true } },
                lessons: { where: studentVisibleLessonWhere, select: { title: true } },
              },
            },
          },
        },
      },
    });
    let changed = 0;
    for (const course of courses) {
      const text = buildSearchText([
        course.title,
        course.subject.nameEn,
        course.subject.nameSi,
        course.tutor.displayName,
        course.targetExamYear?.toString(),
        course.shortDescription,
        ...course.learningOutcomes.map((outcome) => outcome.outcomeText),
        ...course.units.flatMap((unit) => [
          unit.title,
          unit.syllabusUnit?.titleSi,
          unit.syllabusUnit?.titleEn,
          ...unit.subunits.flatMap((subunit) => [
            subunit.title,
            subunit.syllabusSubunit?.titleSi,
            subunit.syllabusSubunit?.titleEn,
            ...subunit.lessons.map((lesson) => lesson.title),
          ]),
        ]),
        course.fullDescription,
      ]);
      if (text === course.searchText) continue;
      // Raw update: a search refresh is not an edit (no updated_at change).
      await this.prisma.$executeRaw`
        UPDATE courses SET search_text = ${text} WHERE course_id = ${course.id}`;
      changed += 1;
    }
    return changed;
  }
}
