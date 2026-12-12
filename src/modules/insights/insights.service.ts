import { Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { toDto, toDtos } from '../../common/serialization/serialization';
import { Prisma } from '../../generated/prisma/client';
import { EnrolmentStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CourseInsightsDto,
  CourseInsightsSummaryDto,
  type EnrolmentStatsDto,
  HardQuestionDto,
  type HardestQuestionsQueryDto,
  LessonInsightsListDto,
  type QuizInsightsDto,
  type RatingStatsDto,
} from './dto/insights.dto';

/** Percentage with one decimal; 0 when the denominator is 0. */
export function percent(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E'] as const;

const ratingSelect = {
  averageRating: true,
  ratingCount: true,
  star1Count: true,
  star2Count: true,
  star3Count: true,
  star4Count: true,
  star5Count: true,
} satisfies Prisma.CourseRatingStatsSelect;

type RatingRow = Prisma.CourseRatingStatsGetPayload<{ select: typeof ratingSelect }>;

function ratingStats(row: RatingRow | null): RatingStatsDto {
  return {
    average: row ? row.averageRating.toNumber() : 0,
    count: row?.ratingCount ?? 0,
    stars: row
      ? [row.star1Count, row.star2Count, row.star3Count, row.star4Count, row.star5Count]
      : [0, 0, 0, 0, 0],
  };
}

const SCORE_BUCKETS = 10;
const emptyDistribution = (): number[] => Array.from({ length: SCORE_BUCKETS }, () => 0);

/** Quizzes of a course: course-level ones and practice quizzes on its lessons. */
function quizzesOfCourse(courseId: bigint): Prisma.QuizWhereInput {
  return { OR: [{ courseId }, { lesson: { subunit: { unit: { courseId } } } }] };
}

interface QuizStatsRow {
  quizId: bigint;
  attempts: number;
  students: number;
  studentsPassed: number;
  passedAttempts: number;
  averageScore: number | null;
}

interface QuestionStatsRow {
  questionId: bigint;
  quizId: bigint;
  answered: number;
  wrong: number;
  unanswered: number;
}

interface WrongOptionRow {
  questionId: bigint;
  optionId: bigint;
  picks: number;
}

/**
 * Tutor insights (T-INS-02..05). Each figure is one aggregate query
 * (`groupBy`, or typed `$queryRaw` where Prisma cannot express COUNT
 * DISTINCT / FILTER), never a per-row loop. Ownership of the course is
 * checked by the route guard.
 */
@Injectable()
export class InsightsService {
  constructor(private readonly prisma: PrismaService) {}

  /** T-INS-02: every course of the tutor, newest first. */
  async overview(tutorId: bigint): Promise<CourseInsightsSummaryDto[]> {
    const courses = await this.prisma.course.findMany({
      where: { tutorId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, title: true, status: true, ratingStats: { select: ratingSelect } },
    });
    const ids = courses.map((course) => course.id);
    const [enrolments, openReports] = await Promise.all([
      this.enrolmentStats(ids),
      this.openReportCounts(ids),
    ]);
    return toDtos(
      CourseInsightsSummaryDto,
      courses.map((course) => ({
        courseId: course.id,
        title: course.title,
        status: course.status,
        enrolments: enrolments.get(course.id) ?? emptyEnrolments(),
        rating: ratingStats(course.ratingStats),
        openReportCount: openReports.get(course.id) ?? 0,
      })),
    );
  }

  /** T-INS-02/03: one course with its quizzes. */
  async course(courseId: bigint): Promise<CourseInsightsDto> {
    const course = await this.prisma.course.findUniqueOrThrow({
      where: { id: courseId },
      select: { id: true, title: true, status: true, ratingStats: { select: ratingSelect } },
    });
    const quizzes = await this.prisma.quiz.findMany({
      where: quizzesOfCourse(courseId),
      orderBy: [{ isRequired: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, title: true, status: true, isRequired: true, lessonId: true },
    });
    const quizIds = quizzes.map((quiz) => quiz.id);
    const [enrolments, openReports, unreplied, quizStats, distributions] = await Promise.all([
      this.enrolmentStats([courseId]),
      this.openReportCounts([courseId]),
      this.prisma.courseReview.count({
        where: { hiddenAt: null, enrolment: { courseId }, reply: { is: null } },
      }),
      this.quizStats(quizIds),
      this.scoreDistributions(quizIds),
    ]);
    return toDto(CourseInsightsDto, {
      courseId: course.id,
      title: course.title,
      status: course.status,
      enrolments: enrolments.get(courseId) ?? emptyEnrolments(),
      rating: ratingStats(course.ratingStats),
      unrepliedReviewCount: unreplied,
      openReportCount: openReports.get(courseId) ?? 0,
      quizzes: quizzes.map((quiz): QuizInsightsDto => {
        const stats = quizStats.get(quiz.id);
        return {
          quizId: quiz.id,
          title: quiz.title,
          status: quiz.status,
          isRequired: quiz.isRequired,
          lessonId: quiz.lessonId,
          attemptCount: stats?.attempts ?? 0,
          studentCount: stats?.students ?? 0,
          studentsPassed: stats?.studentsPassed ?? 0,
          averageScorePercent:
            stats?.averageScore != null ? Math.round(stats.averageScore * 10) / 10 : null,
          passRatePercent: stats ? percent(stats.passedAttempts, stats.attempts) : null,
          scoreDistribution: distributions.get(quiz.id) ?? emptyDistribution(),
        };
      }),
    });
  }

  /** T-INS-05: views (students who opened) and completions per lesson, in course order. */
  async lessons(courseId: bigint): Promise<LessonInsightsListDto> {
    const lessons = await this.prisma.lesson.findMany({
      where: { subunit: { unit: { courseId } } },
      orderBy: [
        { subunit: { unit: { position: 'asc' } } },
        { subunit: { position: 'asc' } },
        { position: 'asc' },
      ],
      select: {
        id: true,
        title: true,
        subunit: { select: { title: true, unit: { select: { title: true } } } },
      },
    });
    const [progress, activeEnrolments] = await Promise.all([
      lessons.length === 0
        ? Promise.resolve([])
        : this.prisma.lessonProgress.groupBy({
            by: ['lessonId'],
            where: { lessonId: { in: lessons.map((lesson) => lesson.id) } },
            _count: { _all: true, completedAt: true },
          }),
      this.prisma.enrolment.count({ where: { courseId, status: EnrolmentStatus.ACTIVE } }),
    ]);
    const byLesson = new Map(progress.map((row) => [row.lessonId, row._count]));
    return toDto(LessonInsightsListDto, {
      courseId,
      activeEnrolments,
      lessons: lessons.map((lesson) => {
        const counts = byLesson.get(lesson.id);
        const views = counts?._all ?? 0;
        const completions = counts?.completedAt ?? 0;
        return {
          lessonId: lesson.id,
          unitTitle: lesson.subunit.unit.title,
          subunitTitle: lesson.subunit.title,
          title: lesson.title,
          viewCount: views,
          completionCount: completions,
          completionRatePercent: percent(completions, views),
        };
      }),
    });
  }

  /**
   * T-INS-04: questions with the highest wrong-answer rate in submitted
   * attempts (unanswered counts as wrong, as in scoring), with the wrong
   * option students chose most.
   */
  async hardestQuestions(
    courseId: bigint,
    query: HardestQuestionsQueryDto,
  ): Promise<HardQuestionDto[]> {
    const quizzes = await this.prisma.quiz.findMany({
      where: {
        AND: [quizzesOfCourse(courseId), ...(query.quizId ? [{ id: BigInt(query.quizId) }] : [])],
      },
      select: { id: true, title: true },
    });
    if (query.quizId && quizzes.length === 0) {
      throw AppException.notFound('We could not find that quiz in this course.');
    }
    if (quizzes.length === 0) return [];

    const stats = await this.prisma.$queryRaw<QuestionStatsRow[]>`
      SELECT ans.question_id AS "questionId",
             ans.quiz_id AS "quizId",
             count(*)::int AS answered,
             count(*) FILTER (WHERE ans.is_correct IS NOT TRUE)::int AS wrong,
             count(*) FILTER (WHERE ans.selected_option_id IS NULL)::int AS unanswered
      FROM quiz_attempts a
      JOIN quiz_attempt_answers ans ON ans.attempt_id = a.attempt_id
      WHERE a.quiz_id IN (${Prisma.join(quizzes.map((quiz) => quiz.id))})
        AND a.submitted_at IS NOT NULL
      GROUP BY ans.question_id, ans.quiz_id
      HAVING count(*) >= ${query.minAnswers}
      ORDER BY (count(*) FILTER (WHERE ans.is_correct IS NOT TRUE))::float8 / count(*) DESC,
               count(*) DESC,
               ans.question_id
      LIMIT ${query.limit}`;
    if (stats.length === 0) return [];
    const questionIds = stats.map((row) => row.questionId);

    const [wrongOptions, questions] = await Promise.all([
      this.prisma.$queryRaw<WrongOptionRow[]>`
        SELECT DISTINCT ON (ans.question_id)
               ans.question_id AS "questionId",
               ans.selected_option_id AS "optionId",
               count(*)::int AS picks
        FROM quiz_attempts a
        JOIN quiz_attempt_answers ans ON ans.attempt_id = a.attempt_id
        WHERE ans.question_id IN (${Prisma.join(questionIds)})
          AND a.submitted_at IS NOT NULL
          AND ans.is_correct = false
          AND ans.selected_option_id IS NOT NULL
        GROUP BY ans.question_id, ans.selected_option_id
        ORDER BY ans.question_id, count(*) DESC, ans.selected_option_id`,
      this.prisma.quizQuestion.findMany({
        // `archivedAt: undefined` includes archived questions (see the archivable extension).
        where: { id: { in: questionIds }, archivedAt: undefined },
        select: {
          id: true,
          questionText: true,
          imageFileId: true,
          archivedAt: true,
          options: { orderBy: { position: 'asc' }, select: { id: true, optionText: true } },
        },
      }),
    ]);
    const quizTitles = new Map(quizzes.map((quiz) => [quiz.id, quiz.title]));
    const questionById = new Map(questions.map((question) => [question.id, question]));
    const wrongByQuestion = new Map(wrongOptions.map((row) => [row.questionId, row]));

    return toDtos(
      HardQuestionDto,
      stats.flatMap((row) => {
        const question = questionById.get(row.questionId);
        if (!question) return [];
        const wrong = wrongByQuestion.get(row.questionId);
        const optionIndex = wrong ? question.options.findIndex((o) => o.id === wrong.optionId) : -1;
        const option = optionIndex >= 0 ? question.options[optionIndex] : undefined;
        return [
          {
            questionId: row.questionId,
            quizId: row.quizId,
            quizTitle: quizTitles.get(row.quizId) ?? '',
            questionText: question.questionText,
            hasImage: question.imageFileId !== null,
            isArchived: question.archivedAt !== null,
            answerCount: row.answered,
            wrongCount: row.wrong,
            unansweredCount: row.unanswered,
            wrongRatePercent: percent(row.wrong, row.answered),
            mostCommonWrongOption:
              wrong && option
                ? {
                    optionId: option.id,
                    label: OPTION_LABELS[optionIndex] ?? String(optionIndex + 1),
                    optionText: option.optionText,
                    pickCount: wrong.picks,
                  }
                : null,
          },
        ];
      }),
    );
  }

  private async enrolmentStats(courseIds: bigint[]): Promise<Map<bigint, EnrolmentStatsDto>> {
    if (courseIds.length === 0) return new Map();
    const rows = await this.prisma.enrolment.groupBy({
      by: ['courseId', 'status'],
      where: { courseId: { in: courseIds } },
      _count: { _all: true, completedAt: true },
    });
    const result = new Map<bigint, EnrolmentStatsDto>();
    for (const row of rows) {
      const stats = result.get(row.courseId) ?? emptyEnrolments();
      stats.total += row._count._all;
      stats.completed += row._count.completedAt;
      if (row.status === EnrolmentStatus.ACTIVE) stats.active += row._count._all;
      result.set(row.courseId, stats);
    }
    for (const stats of result.values()) {
      stats.completionRatePercent = percent(stats.completed, stats.total);
    }
    return result;
  }

  private async quizStats(quizIds: bigint[]): Promise<Map<bigint, QuizStatsRow>> {
    if (quizIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<QuizStatsRow[]>`
      SELECT a.quiz_id AS "quizId",
             count(*)::int AS attempts,
             count(DISTINCT a.enrolment_id)::int AS students,
             count(DISTINCT a.enrolment_id) FILTER (WHERE a.passed)::int AS "studentsPassed",
             count(*) FILTER (WHERE a.passed)::int AS "passedAttempts",
             avg(a.score_percent)::float8 AS "averageScore"
      FROM quiz_attempts a
      WHERE a.quiz_id IN (${Prisma.join(quizIds)})
        AND a.submitted_at IS NOT NULL
      GROUP BY a.quiz_id`;
    return new Map(rows.map((row) => [row.quizId, row]));
  }

  /** Submitted attempts per 10-point score bucket; 100% falls in the last one. */
  private async scoreDistributions(quizIds: bigint[]): Promise<Map<bigint, number[]>> {
    if (quizIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<{ quizId: bigint; bucket: number; count: number }[]>`
      SELECT a.quiz_id AS "quizId",
             LEAST(floor(a.score_percent / 10), ${SCORE_BUCKETS - 1})::int AS bucket,
             count(*)::int AS count
      FROM quiz_attempts a
      WHERE a.quiz_id IN (${Prisma.join(quizIds)})
        AND a.submitted_at IS NOT NULL
        AND a.score_percent IS NOT NULL
      GROUP BY 1, 2`;
    const result = new Map<bigint, number[]>();
    for (const row of rows) {
      const buckets = result.get(row.quizId) ?? emptyDistribution();
      buckets[row.bucket] = row.count;
      result.set(row.quizId, buckets);
    }
    return result;
  }

  /** OPEN and IN_REVIEW reports per course, whatever their target. */
  private async openReportCounts(courseIds: bigint[]): Promise<Map<bigint, number>> {
    if (courseIds.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<{ courseId: bigint; count: number }[]>`
      SELECT t.course_id AS "courseId", count(*)::int AS count
      FROM (
        SELECT u.course_id
        FROM problem_reports r
        JOIN lessons l ON l.lesson_id = r.lesson_id
        JOIN course_subunits s ON s.subunit_id = l.subunit_id
        JOIN course_units u ON u.unit_id = s.unit_id
        WHERE r.status IN ('open', 'in_review')
        UNION ALL
        SELECT coalesce(qz.course_id, u.course_id)
        FROM problem_reports r
        JOIN quiz_questions qq ON qq.question_id = r.quiz_question_id
        JOIN quizzes qz ON qz.quiz_id = qq.quiz_id
        LEFT JOIN lessons l ON l.lesson_id = qz.lesson_id
        LEFT JOIN course_subunits s ON s.subunit_id = l.subunit_id
        LEFT JOIN course_units u ON u.unit_id = s.unit_id
        WHERE r.status IN ('open', 'in_review')
        UNION ALL
        SELECT u.course_id
        FROM problem_reports r
        JOIN past_paper_questions p ON p.ppq_id = r.ppq_id
        JOIN lessons l ON l.lesson_id = p.lesson_id
        JOIN course_subunits s ON s.subunit_id = l.subunit_id
        JOIN course_units u ON u.unit_id = s.unit_id
        WHERE r.status IN ('open', 'in_review')
      ) AS t (course_id)
      WHERE t.course_id IN (${Prisma.join(courseIds)})
      GROUP BY t.course_id`;
    return new Map(rows.map((row) => [row.courseId, row.count]));
  }
}

function emptyEnrolments(): EnrolmentStatsDto {
  return { active: 0, total: 0, completed: 0, completionRatePercent: 0 };
}
