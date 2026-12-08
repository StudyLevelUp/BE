import { Injectable } from '@nestjs/common';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import {
  ENROLLED_ACCESS_COURSE_STATUSES,
  studentVisibleLessonWhere,
} from '../../common/authorization/visibility';
import { PageDto } from '../../common/dto/pagination.dto';
import { toDto } from '../../common/serialization/serialization';
import { addDays, colomboDate, dateColumnToString } from '../../common/utils/dates';
import type { Prisma } from '../../generated/prisma/client';
import { CourseStatus, EnrolmentStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { CourseCardsService, courseCardSelect } from '../catalogue/course-cards.service';
import { MediaUrlService } from '../media/media-url.service';
import { CourseCompletionService, progressPercent } from './course-completion.service';
import {
  CourseStructureService,
  flattenLessons,
  type StructureLesson,
} from './course-structure.service';
import {
  ContinueLearningDto,
  CourseProgressDto,
  MyCourseDto,
  MyCoursesQueryDto,
  StudyStreakDto,
  WeakAreasDto,
} from './dto/dashboard.dto';
import { computeStreaks, LearningStatus } from './learning-status';
import { attemptRowSelect, buildQuizResults } from './quiz-results';

/** More than any student will enrol in during the pilot; lists are filtered in memory. */
const MAX_ENROLMENTS = 500;
const STREAK_WINDOW_DAYS = 365;
const STREAK_HISTORY_DAYS = 30;

const activeStudyableEnrolment = (studentId: bigint): Prisma.EnrolmentWhereInput => ({
  studentId,
  status: EnrolmentStatus.ACTIVE,
  course: { status: { in: ENROLLED_ACCESS_COURSE_STATUSES } },
});

export function learningStatus(completedAt: Date | null, hasActivity: boolean): LearningStatus {
  if (completedAt) return LearningStatus.Completed;
  return hasActivity ? LearningStatus.InProgress : LearningStatus.NotStarted;
}

/** Student dashboard (S-DASH-01..05, S-CAT-07). Students only ever see their own data. */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly structure: CourseStructureService,
    private readonly completion: CourseCompletionService,
    private readonly cards: CourseCardsService,
    private readonly mediaUrls: MediaUrlService,
  ) {}

  /** My courses with progress and status, most recently studied first (S-DASH-01). */
  async listMyCourses(studentId: bigint, query: MyCoursesQueryDto): Promise<PageDto<MyCourseDto>> {
    const enrolments = await this.prisma.enrolment.findMany({
      where: activeStudyableEnrolment(studentId),
      orderBy: { enrolledAt: 'desc' },
      take: MAX_ENROLMENTS,
      select: {
        id: true,
        enrolledAt: true,
        completedAt: true,
        course: { select: { ...courseCardSelect, status: true } },
      },
    });
    const ids = enrolments.map((enrolment) => enrolment.id);
    const [completedCounts, lastOpened, lastAttempt, cards] = await Promise.all([
      this.prisma.lessonProgress.groupBy({
        by: ['enrolmentId'],
        where: {
          enrolmentId: { in: ids },
          completedAt: { not: null },
          lesson: studentVisibleLessonWhere,
        },
        _count: { _all: true },
      }),
      this.prisma.lessonProgress.groupBy({
        by: ['enrolmentId'],
        where: { enrolmentId: { in: ids } },
        _max: { lastOpenedAt: true },
      }),
      this.prisma.quizAttempt.groupBy({
        by: ['enrolmentId'],
        where: { enrolmentId: { in: ids } },
        _max: { startedAt: true },
      }),
      this.cards.toCards(enrolments.map((enrolment) => enrolment.course)),
    ]);
    const completedBy = new Map(completedCounts.map((row) => [row.enrolmentId, row._count._all]));
    const openedBy = new Map(lastOpened.map((row) => [row.enrolmentId, row._max.lastOpenedAt]));
    const attemptedBy = new Map(lastAttempt.map((row) => [row.enrolmentId, row._max.startedAt]));

    const items = enrolments
      .map((enrolment, index) => {
        const card = cards[index];
        if (!card) throw new Error('Course card missing');
        const activityTimes = [openedBy.get(enrolment.id), attemptedBy.get(enrolment.id)]
          .filter((value): value is Date => value instanceof Date)
          .map((value) => value.getTime());
        const lastActivityAt = activityTimes.length ? new Date(Math.max(...activityTimes)) : null;
        const lessonsCompleted = Math.min(completedBy.get(enrolment.id) ?? 0, card.lessonCount);
        return toDto(MyCourseDto, {
          course: card,
          status: learningStatus(enrolment.completedAt, lastActivityAt !== null),
          progressPercent: progressPercent(lessonsCompleted, card.lessonCount),
          lessonsCompleted,
          lessonsTotal: card.lessonCount,
          enrolledAt: enrolment.enrolledAt,
          completedAt: enrolment.completedAt,
          lastActivityAt,
          isUnpublished: enrolment.course.status === CourseStatus.UNPUBLISHED,
        });
      })
      .filter((item) => query.status === undefined || item.status === query.status)
      .sort(
        (a, b) =>
          (b.lastActivityAt?.getTime() ?? 0) - (a.lastActivityAt?.getTime() ?? 0) ||
          b.enrolledAt.getTime() - a.enrolledAt.getTime(),
      );
    return PageDto.of(items.slice(query.skip, query.skip + query.pageSize), query, items.length);
  }

  /** Progress in one course: units, required quizzes, completion (S-DASH-02, S-DASH-03). */
  async getCourseProgress(enrolment: EnrolmentContext): Promise<CourseProgressDto> {
    const { enrolmentId, courseId } = enrolment;
    const [course, enrolmentRow, units, quizzes, completedRows, attempts, facts] =
      await Promise.all([
        this.prisma.course.findUniqueOrThrow({ where: { id: courseId }, select: { title: true } }),
        this.prisma.enrolment.findUniqueOrThrow({
          where: { id: enrolmentId },
          select: { completedAt: true, _count: { select: { lessonProgress: true } } },
        }),
        this.structure.loadUnits(courseId),
        this.structure.loadQuizzes(courseId),
        this.prisma.lessonProgress.findMany({
          where: { enrolmentId, completedAt: { not: null } },
          select: { lessonId: true },
        }),
        this.prisma.quizAttempt.findMany({ where: { enrolmentId }, select: attemptRowSelect }),
        this.completion.facts(enrolmentId, courseId),
      ]);
    const completed = new Set(completedRows.map((row) => row.lessonId));
    const countDone = (lessons: readonly StructureLesson[]) =>
      lessons.filter((lesson) => completed.has(lesson.id)).length;

    return toDto(CourseProgressDto, {
      courseId,
      title: course.title,
      status: learningStatus(
        enrolmentRow.completedAt,
        enrolmentRow._count.lessonProgress > 0 || attempts.length > 0,
      ),
      progressPercent: progressPercent(facts.lessonsCompleted, facts.lessonsTotal),
      lessonsCompleted: facts.lessonsCompleted,
      lessonsTotal: facts.lessonsTotal,
      requiredQuizzesPassed: facts.requiredQuizzesPassed,
      requiredQuizzesTotal: facts.requiredQuizzesTotal,
      completedAt: enrolmentRow.completedAt,
      units: units.map((unit) => {
        const lessons = unit.subunits.flatMap((subunit) => subunit.lessons);
        return {
          id: unit.id,
          title: unit.title,
          lessonsCompleted: countDone(lessons),
          lessonsTotal: lessons.length,
        };
      }),
      quizzes: buildQuizResults(quizzes, attempts),
    });
  }

  /**
   * Weak areas (S-DASH-04): questions whose latest submitted answer is wrong,
   * grouped by the course subunit of the lesson they point to (the
   * question's review lesson, else the lesson the quiz belongs to).
   */
  async getWeakAreas(enrolment: EnrolmentContext): Promise<WeakAreasDto> {
    const { enrolmentId, courseId } = enrolment;
    const [answers, submittedAttempts] = await Promise.all([
      this.prisma.quizAttemptAnswer.findMany({
        where: { attempt: { enrolmentId, submittedAt: { not: null } }, isCorrect: { not: null } },
        select: {
          questionId: true,
          isCorrect: true,
          attempt: { select: { submittedAt: true } },
          question: { select: { reviewLessonId: true, quiz: { select: { lessonId: true } } } },
        },
      }),
      this.prisma.quizAttempt.count({ where: { enrolmentId, submittedAt: { not: null } } }),
    ]);

    const latest = new Map<bigint, (typeof answers)[number]>();
    for (const answer of answers) {
      const current = latest.get(answer.questionId);
      const time = answer.attempt.submittedAt?.getTime() ?? 0;
      if (!current || time > (current.attempt.submittedAt?.getTime() ?? 0)) {
        latest.set(answer.questionId, answer);
      }
    }
    const wrongLessonIds: (bigint | null)[] = [...latest.values()]
      .filter((answer) => answer.isCorrect === false)
      .map((answer) => answer.question.reviewLessonId ?? answer.question.quiz.lessonId);

    const lessonIds = [...new Set(wrongLessonIds.filter((id): id is bigint => id !== null))];
    const lessons = lessonIds.length
      ? await this.prisma.lesson.findMany({
          where: {
            id: { in: lessonIds },
            ...studentVisibleLessonWhere,
            subunit: { unit: { courseId } },
          },
          select: {
            id: true,
            title: true,
            position: true,
            subunit: {
              select: {
                id: true,
                title: true,
                position: true,
                syllabusSubunit: {
                  select: { id: true, code: true, titleSi: true, titleEn: true },
                },
                unit: { select: { title: true, position: true } },
              },
            },
          },
        })
      : [];
    const lessonById = new Map(lessons.map((lesson) => [lesson.id, lesson]));

    interface Area {
      subunit: (typeof lessons)[number]['subunit'];
      wrong: number;
      lessons: Map<bigint, { id: bigint; title: string; position: number }>;
    }
    const areas = new Map<bigint, Area>();
    let unlinked = 0;
    for (const lessonId of wrongLessonIds) {
      const lesson = lessonId === null ? undefined : lessonById.get(lessonId);
      if (!lesson) {
        unlinked += 1;
        continue;
      }
      const area = areas.get(lesson.subunit.id) ?? {
        subunit: lesson.subunit,
        wrong: 0,
        lessons: new Map(),
      };
      area.wrong += 1;
      area.lessons.set(lesson.id, {
        id: lesson.id,
        title: lesson.title,
        position: lesson.position,
      });
      areas.set(lesson.subunit.id, area);
    }

    return toDto(WeakAreasDto, {
      areas: [...areas.values()]
        .sort(
          (a, b) =>
            b.wrong - a.wrong ||
            a.subunit.unit.position - b.subunit.unit.position ||
            a.subunit.position - b.subunit.position,
        )
        .map((area) => ({
          subunitId: area.subunit.id,
          subunitTitle: area.subunit.title,
          unitTitle: area.subunit.unit.title,
          syllabusSubunit: area.subunit.syllabusSubunit,
          wrongAnswerCount: area.wrong,
          lessons: [...area.lessons.values()]
            .sort((a, b) => a.position - b.position)
            .map(({ id, title }) => ({ id, title })),
        })),
      unlinkedWrongAnswerCount: unlinked,
      submittedAttempts,
    });
  }

  /**
   * "Continue learning" (S-CAT-07): the lesson opened last, or the next
   * unfinished lesson after it when it is complete; with no history, the
   * first lesson of the most recent enrolment.
   */
  async getContinueLearning(studentId: bigint): Promise<ContinueLearningDto> {
    const latest = await this.prisma.lessonProgress.findFirst({
      where: { enrolment: activeStudyableEnrolment(studentId), lesson: studentVisibleLessonWhere },
      orderBy: { lastOpenedAt: 'desc' },
      select: {
        enrolmentId: true,
        lessonId: true,
        enrolment: { select: { courseId: true } },
      },
    });
    if (latest) {
      return this.continueIn(latest.enrolmentId, latest.enrolment.courseId, latest.lessonId);
    }

    const recent = await this.prisma.enrolment.findMany({
      where: activeStudyableEnrolment(studentId),
      orderBy: { enrolledAt: 'desc' },
      take: 5,
      select: { id: true, courseId: true },
    });
    for (const enrolment of recent) {
      const result = await this.continueIn(enrolment.id, enrolment.courseId, null);
      if (result.item) return result;
    }
    return toDto(ContinueLearningDto, { item: null });
  }

  /** Study streak and time from `study_activity_days` (S-DASH-05). */
  async getStudyStreak(studentId: bigint): Promise<StudyStreakDto> {
    const today = colomboDate();
    const days = await this.prisma.studyActivityDay.findMany({
      where: {
        studentId,
        activityDate: { gte: addDays(today, -STREAK_WINDOW_DAYS) },
        secondsStudied: { gt: 0 },
      },
      orderBy: { activityDate: 'desc' },
      select: { activityDate: true, secondsStudied: true },
    });
    const streaks = computeStreaks(
      days.map((day) => day.activityDate),
      today,
    );
    const sumSince = (from: Date) =>
      days
        .filter((day) => day.activityDate.getTime() >= from.getTime())
        .reduce((total, day) => total + day.secondsStudied, 0);
    const historyStart = addDays(today, -(STREAK_HISTORY_DAYS - 1));
    return toDto(StudyStreakDto, {
      ...streaks,
      todaySeconds: sumSince(today),
      last7DaysSeconds: sumSince(addDays(today, -6)),
      days: days
        .filter((day) => day.activityDate.getTime() >= historyStart.getTime())
        .map((day) => ({
          date: dateColumnToString(day.activityDate),
          seconds: day.secondsStudied,
        })),
    });
  }

  private async continueIn(
    enrolmentId: bigint,
    courseId: bigint,
    lastLessonId: bigint | null,
  ): Promise<ContinueLearningDto> {
    const [course, units, progress] = await Promise.all([
      this.prisma.course.findUniqueOrThrow({
        where: { id: courseId },
        select: { title: true, slug: true, thumbnailFile: { select: { storageKey: true } } },
      }),
      this.structure.loadUnits(courseId),
      this.prisma.lessonProgress.findMany({
        where: { enrolmentId },
        select: { lessonId: true, completedAt: true, resumePositionSeconds: true },
      }),
    ]);
    const lessons = flattenLessons(units);
    if (lessons.length === 0) return toDto(ContinueLearningDto, { item: null });
    const byLesson = new Map(progress.map((row) => [row.lessonId, row]));
    const isDone = (lesson: StructureLesson) => byLesson.get(lesson.id)?.completedAt != null;

    const lastIndex = lastLessonId === null ? -1 : lessons.findIndex((l) => l.id === lastLessonId);
    const last = lastIndex >= 0 ? lessons[lastIndex] : undefined;
    let target: StructureLesson | undefined;
    if (last && !isDone(last)) {
      target = last;
    } else if (last) {
      target =
        lessons.slice(lastIndex + 1).find((lesson) => !isDone(lesson)) ??
        lessons.find((lesson) => !isDone(lesson)) ??
        last;
    } else {
      target = lessons.find((lesson) => !isDone(lesson)) ?? lessons[0];
    }
    if (!target) return toDto(ContinueLearningDto, { item: null });

    const completedCount = lessons.filter(isDone).length;
    return toDto(ContinueLearningDto, {
      item: {
        courseId,
        courseTitle: course.title,
        courseSlug: course.slug,
        thumbnailUrl: await this.mediaUrls.viewUrl(course.thumbnailFile),
        lessonId: target.id,
        lessonTitle: target.title,
        resumePositionSeconds: isDone(target)
          ? 0
          : (byLesson.get(target.id)?.resumePositionSeconds ?? 0),
        durationSeconds: target.durationSeconds,
        progressPercent: progressPercent(completedCount, lessons.length),
      },
    });
  }
}
