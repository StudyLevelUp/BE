import { Injectable } from '@nestjs/common';
import { studentVisibleLessonWhere } from '../../common/authorization/visibility';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { courseQuizzesWhere } from './course-structure.service';

export interface CompletionFacts {
  lessonsTotal: number;
  lessonsCompleted: number;
  requiredQuizzesTotal: number;
  requiredQuizzesPassed: number;
}

/**
 * Course completion rule (S-DASH-03, spec §8.2): every ready lesson is
 * complete and every published required quiz has a passing attempt. A course
 * with no ready lessons is never complete. Pure, unit-tested.
 */
export function isCourseComplete(facts: CompletionFacts): boolean {
  return (
    facts.lessonsTotal > 0 &&
    facts.lessonsCompleted >= facts.lessonsTotal &&
    facts.requiredQuizzesPassed >= facts.requiredQuizzesTotal
  );
}

/** Whole-number percentage of completed lessons, 0-100. */
export function progressPercent(completed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.floor((completed / total) * 100));
}

export interface CompletionOutcome {
  completedAt: Date | null;
  /** This call completed the course. */
  newlyCompleted: boolean;
  facts: CompletionFacts;
}

/**
 * Recomputes an enrolment's completion inside the caller's transaction:
 * after a lesson completes (heartbeat or manual) and after a quiz attempt is
 * submitted (Phase 4). Completion is sticky (DESIGN A23): once a student has
 * completed a course, content the tutor adds later does not take it away.
 */
@Injectable()
export class CourseCompletionService {
  constructor(private readonly prisma: PrismaService) {}

  async facts(
    enrolmentId: bigint,
    courseId: bigint,
    db: PrismaTx = this.prisma,
  ): Promise<CompletionFacts> {
    const readyLessonInCourse = { ...studentVisibleLessonWhere, subunit: { unit: { courseId } } };
    const [lessonsTotal, lessonsCompleted, requiredQuizzes] = await Promise.all([
      db.lesson.count({ where: readyLessonInCourse }),
      db.lessonProgress.count({
        where: { enrolmentId, completedAt: { not: null }, lesson: readyLessonInCourse },
      }),
      db.quiz.findMany({
        where: { ...courseQuizzesWhere(courseId), isRequired: true },
        select: { id: true },
      }),
    ]);
    const requiredIds = requiredQuizzes.map((quiz) => quiz.id);
    const passed = requiredIds.length
      ? await db.quizAttempt.findMany({
          where: { enrolmentId, passed: true, quizId: { in: requiredIds } },
          distinct: ['quizId'],
          select: { quizId: true },
        })
      : [];
    return {
      lessonsTotal,
      lessonsCompleted,
      requiredQuizzesTotal: requiredIds.length,
      requiredQuizzesPassed: passed.length,
    };
  }

  async recompute(enrolmentId: bigint, db: PrismaTx): Promise<CompletionOutcome> {
    const enrolment = await db.enrolment.findUniqueOrThrow({
      where: { id: enrolmentId },
      select: { courseId: true, completedAt: true },
    });
    const facts = await this.facts(enrolmentId, enrolment.courseId, db);
    if (enrolment.completedAt) {
      return { completedAt: enrolment.completedAt, newlyCompleted: false, facts };
    }
    if (!isCourseComplete(facts)) return { completedAt: null, newlyCompleted: false, facts };

    const now = new Date();
    const updated = await db.enrolment.updateMany({
      where: { id: enrolmentId, completedAt: null },
      data: { completedAt: now },
    });
    if (updated.count === 1) return { completedAt: now, newlyCompleted: true, facts };
    // A concurrent request completed it first.
    const current = await db.enrolment.findUniqueOrThrow({
      where: { id: enrolmentId },
      select: { completedAt: true },
    });
    return { completedAt: current.completedAt, newlyCompleted: false, facts };
  }
}
