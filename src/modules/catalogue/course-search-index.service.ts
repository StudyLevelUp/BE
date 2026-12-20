import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '../../generated/prisma/client';
import { studentVisibleLessonWhere } from '../../common/authorization/visibility';
import { PrismaService } from '../../prisma/prisma.service';
import { buildSearchText } from './search-text';

/** Courses rebuilt per database round trip. */
const BATCH = 200;

/** A course to rebuild, with the stale mark it had when read (exact, as text). */
interface Pending {
  id: bigint;
  stale: string | null;
}

/**
 * Keeps `courses.search_text` and `search_sound` (S-CAT-03 search) in step
 * with what a course says. Database triggers set `search_stale_at` whenever
 * a title, description, outline row, subject, tutor or syllabus name changes;
 * this service rebuilds only those courses, every 30 seconds. At start-up
 * it checks every course once, so a change to the rules in search-text.ts
 * reaches existing courses.
 */
@Injectable()
export class CourseSearchIndexService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CourseSearchIndexService.name);
  /** The pass in progress; passes never overlap. */
  private current: Promise<void> = Promise.resolve();
  private busy = false;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    // In the background: start-up does not wait for it.
    void this.rebuildAll();
  }

  @Cron(CronExpression.EVERY_30_SECONDS, { name: 'course-search-index' })
  async onSchedule(): Promise<void> {
    // A tick that finds a pass still running is skipped: the next one follows.
    if (!this.busy) await this.rebuildStale();
  }

  /** Rebuilds the courses whose text changed since their last rebuild. */
  async rebuildStale(): Promise<void> {
    await this.run('stale', () => this.pass(true));
  }

  /** Checks every course (start-up, or after the rules change). */
  async rebuildAll(): Promise<void> {
    await this.run('all', () => this.pass(false));
  }

  /** Rebuilds these courses now (tests, and callers that cannot wait). */
  async rebuild(courseIds: bigint[]): Promise<number> {
    if (courseIds.length === 0) return 0;
    const pending = await this.prisma.$queryRaw<Pending[]>`
      SELECT course_id AS id, search_stale_at::text AS stale
      FROM courses WHERE course_id IN (${Prisma.join(courseIds)})`;
    return this.write(pending);
  }

  /** Runs a pass after any pass in progress; resolves when it is done. */
  private run(scope: string, work: () => Promise<number>): Promise<void> {
    this.current = this.current.then(async () => {
      this.busy = true;
      try {
        const changed = await work();
        if (changed > 0) this.logger.log({ scope, changed }, 'Course search text rebuilt');
      } catch (error) {
        this.logger.error({ err: error, scope }, 'Course search text rebuild failed');
      } finally {
        this.busy = false;
      }
    });
    return this.current;
  }

  /** Walks the courses (only stale ones, or all) in batches; returns how many changed. */
  private async pass(staleOnly: boolean): Promise<number> {
    const onlyStale = staleOnly ? Prisma.sql`AND search_stale_at IS NOT NULL` : Prisma.empty;
    let after = 0n;
    let changed = 0;
    for (;;) {
      const batch = await this.prisma.$queryRaw<Pending[]>`
        SELECT course_id AS id, search_stale_at::text AS stale
        FROM courses
        WHERE course_id > ${after} ${onlyStale}
        ORDER BY course_id
        LIMIT ${BATCH}`;
      const last = batch.at(-1);
      if (!last) break;
      changed += await this.write(batch);
      after = last.id;
    }
    return changed;
  }

  /** Builds and stores the text of these courses; returns how many changed. */
  private async write(pending: Pending[]): Promise<number> {
    const staleById = new Map(pending.map((row) => [row.id, row.stale]));
    const courses = await this.prisma.course.findMany({
      where: { id: { in: [...staleById.keys()] } },
      select: {
        id: true,
        title: true,
        shortDescription: true,
        fullDescription: true,
        targetExamYear: true,
        medium: true,
        searchText: true,
        searchSound: true,
        subject: { select: { nameEn: true, nameSi: true, code: true } },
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
      const stale = staleById.get(course.id) ?? null;
      const { text, sound } = buildSearchText([
        course.title,
        course.subject.nameEn,
        course.subject.nameSi,
        course.subject.code.replaceAll('_', ' '),
        course.tutor.displayName,
        course.targetExamYear?.toString(),
        course.medium,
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
      const same = text === course.searchText && sound === course.searchSound;
      if (same && stale === null) continue;
      // Raw update: a search refresh is not an edit (no updated_at change).
      // Cleared only if nothing marked the course again since it was read;
      // otherwise it stays stale and the next run picks up the newer text.
      await this.prisma.$executeRaw`
        UPDATE courses
        SET search_text = ${text}, search_sound = ${sound}, search_stale_at = NULL
        WHERE course_id = ${course.id}
          AND search_stale_at IS NOT DISTINCT FROM ${stale}::timestamptz`;
      if (!same) changed += 1;
    }
    return changed;
  }
}
