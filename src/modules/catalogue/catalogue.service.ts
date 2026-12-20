import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../../common/authorization/auth-user';
import { Role } from '../../common/authorization/role';
import {
  catalogueCourseWhere,
  playableVideoWhere,
  publicTutorWhere,
  studentStudyableCourseWhere,
  studentVisibleLessonWhere,
  studentVisibleQuizWhere,
} from '../../common/authorization/visibility';
import { PageDto } from '../../common/dto/pagination.dto';
import { AppException } from '../../common/errors/app.exception';
import { decimalToNumber, toDto, toDtos } from '../../common/serialization/serialization';
import { dateColumnToString } from '../../common/utils/dates';
import { isBigIntId } from '../../common/utils/ids';
import { type CourseRatingStats, Prisma } from '../../generated/prisma/client';
import {
  AccountStatus,
  ContentPlacement,
  EnrolmentStatus,
  VerificationStatus,
  VideoStatus,
} from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { PlaybackDto } from '../media/dto/playback.dto';
import { MediaUrlService } from '../media/media-url.service';
import { PlaybackService, playableVideoSelect } from '../media/playback/playback.service';
import { escapeLikePattern } from '../subjects/subjects.service';
import { SINHALA_JOINERS, searchWords } from './catalogue-search';
import { isLatinWord, looseSpelling } from './search-text';

/** Shortest word, and shortest loose spelling, compared by sound (shorter ones match too much). */
const MIN_SOUND_WORD = 4;
/** Shortest word compared by similarity (shorter ones are close to too many words). */
const MIN_FUZZY_WORD = 6;
/**
 * pg_trgm word_similarity a close match needs (0..1). Measured on the pilot
 * courses: real misspellings score 0.57 and up, unrelated words up to 0.47.
 */
const FUZZY_LATIN_THRESHOLD = 0.55;
const FUZZY_SINHALA_THRESHOLD = 0.6;
import {
  syllabusSubunitLabelSelect,
  syllabusUnitLabel,
  syllabusUnitLabelSelect,
} from '../subjects/syllabus-labels';
import { CourseCardsService, courseCardSelect } from './course-cards.service';
import { CatalogueQueryDto, CourseCardDto, CourseSort } from './dto/course-card.dto';
import { CourseDetailDto, RatingSummaryDto } from './dto/course-detail.dto';
import {
  ComingSoonItemDto,
  PublicReviewDto,
  QuoteDto,
  type QuotePlacementParam,
  ReviewListQueryDto,
  TutorPublicProfileDto,
} from './dto/public-content.dto';

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const EDIT_TOLERANCE_MS = 60_000;

/**
 * "Kasun P." / "කසුන් පෙ.": first name and the first letter (grapheme, so
 * Sinhala vowel signs stay attached) of the last name. Reviews are public
 * and many students are minors.
 */
export function reviewerDisplayName(fullName: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/u)
    .filter((part) => part.length > 0);
  const first = parts[0];
  if (!first) return 'Student';
  const last = parts.length > 1 ? parts[parts.length - 1] : undefined;
  if (!last) return first;
  const initial = GRAPHEMES.segment(last)[Symbol.iterator]().next().value?.segment ?? '';
  return `${first} ${initial}.`;
}

export const qualificationPublicSelect = {
  id: true,
  qualificationType: true,
  title: true,
  institution: true,
  fieldOfStudy: true,
  startYear: true,
  endYear: true,
  isCurrentlyStudying: true,
  verificationStatus: true,
} satisfies Prisma.TutorQualificationSelect;

type QualificationRow = Prisma.TutorQualificationGetPayload<{
  select: typeof qualificationPublicSelect;
}>;

export function toPublicQualification(row: QualificationRow) {
  const { verificationStatus, ...rest } = row;
  return { ...rest, isVerified: verificationStatus === VerificationStatus.VERIFIED };
}

/**
 * Visitor-facing catalogue (spec §8.1): published courses by approved tutors
 * only, ready lessons only, and media through short-lived signed URLs.
 */
@Injectable()
export class CatalogueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cards: CourseCardsService,
    private readonly mediaUrls: MediaUrlService,
    private readonly playback: PlaybackService,
  ) {}

  /** S-CAT-01..04: filter, Sinhala-safe search, sort, offset pagination. */
  async listCourses(query: CatalogueQueryDto): Promise<PageDto<CourseCardDto>> {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`c.status = 'published'`,
      Prisma.sql`t.approval_status = 'approved'`,
    ];
    if (query.subjectId !== undefined) {
      conditions.push(Prisma.sql`c.subject_id = ${query.subjectId}`);
    }
    const term = query.q?.normalize('NFC');
    if (term) conditions.push(this.searchCondition(term));
    const where = Prisma.join(conditions, ' AND ');

    const orderBy =
      query.sort === CourseSort.HighestRated
        ? Prisma.sql`rs.average_rating DESC NULLS LAST, rs.rating_count DESC NULLS LAST,
                     c.published_at DESC NULLS LAST, c.course_id DESC`
        : Prisma.sql`c.published_at DESC NULLS LAST, c.course_id DESC`;

    const [countRows, idRows] = await Promise.all([
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT COUNT(*)::int AS total
        FROM courses c JOIN tutor_profiles t ON t.tutor_id = c.tutor_id
        WHERE ${where}`,
      this.prisma.$queryRaw<{ id: bigint }[]>`
        SELECT c.course_id AS id
        FROM courses c
        JOIN tutor_profiles t ON t.tutor_id = c.tutor_id
        LEFT JOIN course_rating_stats rs ON rs.course_id = c.course_id
        WHERE ${where}
        ORDER BY ${orderBy}
        LIMIT ${query.pageSize} OFFSET ${query.skip}`,
    ]);

    const ids = idRows.map((row) => row.id);
    const rows = ids.length
      ? await this.prisma.course.findMany({ where: { id: { in: ids } }, select: courseCardSelect })
      : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const ordered = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    return PageDto.of(await this.cards.toCards(ordered), query, countRows[0]?.total ?? 0);
  }

  /** Course page by id or slug (S-CRS-01..05, S-ENR-03). */
  async getCourse(ref: string, user: AuthUser | undefined): Promise<CourseDetailDto> {
    const course = await this.prisma.course.findFirst({
      where: { ...this.courseRefWhere(ref), ...this.viewableCourseWhere(user) },
      select: {
        id: true,
        slug: true,
        title: true,
        shortDescription: true,
        fullDescription: true,
        status: true,
        medium: true,
        targetStream: true,
        targetExamYear: true,
        publishedAt: true,
        thumbnailFile: { select: { storageKey: true } },
        subject: { select: { id: true, code: true, nameSi: true, nameEn: true, stream: true } },
        learningOutcomes: { select: { outcomeText: true }, orderBy: { position: 'asc' } },
        previewVideo: { select: playableVideoSelect },
        ratingStats: true,
        tutor: {
          select: {
            id: true,
            displayName: true,
            bio: true,
            teachingExperienceYears: true,
            photoFile: { select: { storageKey: true } },
            qualifications: { select: qualificationPublicSelect, orderBy: { sortOrder: 'asc' } },
          },
        },
        units: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            title: true,
            syllabusUnit: { select: syllabusUnitLabelSelect },
            subunits: {
              orderBy: { position: 'asc' },
              select: {
                id: true,
                title: true,
                syllabusSubunit: { select: syllabusSubunitLabelSelect },
                lessons: {
                  where: studentVisibleLessonWhere,
                  orderBy: { position: 'asc' },
                  select: {
                    id: true,
                    title: true,
                    isFreePreview: true,
                    video: { select: { status: true, durationSeconds: true } },
                  },
                },
              },
            },
          },
        },
        quizzes: {
          where: studentVisibleQuizWhere,
          orderBy: { id: 'asc' },
          select: this.quizSummarySelect,
        },
      },
    });
    if (!course) throw AppException.notFound('We could not find that course.');

    const isEnrolled = await this.isEnrolled(course.id, user);
    const lessonQuizzes = await this.prisma.quiz.findMany({
      where: {
        ...studentVisibleQuizWhere,
        lesson: { ...studentVisibleLessonWhere, subunit: { unit: { courseId: course.id } } },
      },
      orderBy: { id: 'asc' },
      select: this.quizSummarySelect,
    });

    let lessonCount = 0;
    let totalDurationSeconds = 0;
    const outline = course.units.map((unit) => ({
      id: unit.id,
      title: unit.title,
      syllabusUnit: syllabusUnitLabel(unit.syllabusUnit),
      subunits: unit.subunits.map((subunit) => ({
        id: subunit.id,
        title: subunit.title,
        syllabusSubunit: subunit.syllabusSubunit,
        lessons: subunit.lessons.map((lesson) => {
          const hasVideo = lesson.video?.status === VideoStatus.READY;
          const durationSeconds = hasVideo ? (lesson.video?.durationSeconds ?? null) : null;
          lessonCount += 1;
          totalDurationSeconds += durationSeconds ?? 0;
          return {
            id: lesson.id,
            title: lesson.title,
            durationSeconds,
            hasVideo,
            isFreePreview: lesson.isFreePreview,
            isLocked: !isEnrolled && !lesson.isFreePreview,
          };
        }),
      })),
    }));

    const qualifications = course.tutor.qualifications.map(toPublicQualification);
    const previewVideo =
      course.previewVideo?.status === VideoStatus.READY
        ? await this.playback.createPlayback(course.previewVideo)
        : null;

    return toDto(CourseDetailDto, {
      id: course.id,
      slug: course.slug,
      title: course.title,
      shortDescription: course.shortDescription,
      fullDescription: course.fullDescription,
      thumbnailUrl: await this.mediaUrls.viewUrl(course.thumbnailFile),
      status: course.status,
      subject: course.subject,
      medium: course.medium,
      targetStream: course.targetStream,
      targetExamYear: course.targetExamYear,
      publishedAt: course.publishedAt,
      learningOutcomes: course.learningOutcomes.map((outcome) => outcome.outcomeText),
      lessonCount,
      totalDurationSeconds,
      previewVideo,
      tutor: {
        id: course.tutor.id,
        displayName: course.tutor.displayName,
        photoUrl: await this.mediaUrls.viewUrl(course.tutor.photoFile),
        bio: course.tutor.bio,
        teachingExperienceYears: course.tutor.teachingExperienceYears,
        isVerified: qualifications.some((qualification) => qualification.isVerified),
        qualifications,
      },
      outline,
      quizzes: [...course.quizzes, ...lessonQuizzes].map((quiz) => ({
        id: quiz.id,
        title: quiz.title,
        isRequired: quiz.isRequired,
        questionCount: quiz._count.questions,
        lessonId: quiz.lessonId,
      })),
      rating: this.ratingSummary(course.ratingStats),
      isEnrolled,
    });
  }

  /** Paginated visible reviews of a viewable course, newest first (S-CRS-05). */
  async listReviews(
    courseId: bigint,
    query: ReviewListQueryDto,
    user: AuthUser | undefined,
  ): Promise<PageDto<PublicReviewDto>> {
    const course = await this.prisma.course.findFirst({
      where: { id: courseId, ...this.viewableCourseWhere(user) },
      select: { id: true },
    });
    if (!course) throw AppException.notFound('We could not find that course.');

    const where: Prisma.CourseReviewWhereInput = {
      hiddenAt: null,
      enrolment: { courseId },
      ...(query.rating !== undefined ? { rating: query.rating } : {}),
    };
    const [total, reviews] = await Promise.all([
      this.prisma.courseReview.count({ where }),
      this.prisma.courseReview.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        select: {
          id: true,
          rating: true,
          comment: true,
          createdAt: true,
          updatedAt: true,
          enrolment: { select: { student: { select: { fullName: true } } } },
          reply: { select: { body: true, createdAt: true } },
        },
      }),
    ]);
    const items = reviews.map((review) =>
      toDto(PublicReviewDto, {
        id: review.id,
        rating: review.rating,
        comment: review.comment,
        reviewerName: reviewerDisplayName(review.enrolment.student.fullName),
        createdAt: review.createdAt,
        isEdited: review.updatedAt.getTime() - review.createdAt.getTime() > EDIT_TOLERANCE_MS,
        reply: review.reply,
      }),
    );
    return PageDto.of(items, query, total);
  }

  /** S-CAT-05. */
  async listComingSoon(): Promise<ComingSoonItemDto[]> {
    const items = await this.prisma.comingSoonItem.findMany({
      where: { isActive: true },
      orderBy: [{ displayOrder: 'asc' }, { id: 'asc' }],
      include: { subject: true },
    });
    return toDtos(
      ComingSoonItemDto,
      items.map((item) => ({
        ...item,
        expectedLaunch: item.expectedLaunch ? dateColumnToString(item.expectedLaunch) : null,
        subject: item.subject?.isActive ? item.subject : null,
      })),
    );
  }

  /** S-CAT-06: quotes for the home screen or for empty states. */
  async listQuotes(placement: QuotePlacementParam): Promise<QuoteDto[]> {
    const target = placement === 'home' ? ContentPlacement.HOME : ContentPlacement.EMPTY_STATE;
    const quotes = await this.prisma.motivationalContent.findMany({
      where: { isActive: true, placement: { in: [target, ContentPlacement.BOTH] } },
      orderBy: [{ displayOrder: 'asc' }, { id: 'asc' }],
      include: { imageFile: { select: { storageKey: true } } },
    });
    return Promise.all(
      quotes.map(async (quote) =>
        toDto(QuoteDto, {
          id: quote.id,
          quoteText: quote.quoteText,
          attribution: quote.attribution,
          imageUrl: await this.mediaUrls.viewUrl(quote.imageFile),
        }),
      ),
    );
  }

  /** T-PRO-04: approved, active tutors only; no contact details or documents. */
  /**
   * T-PRO-04. `ownPreview` lets a tutor see their own page as students will,
   * before approval (T-PRO-05); everyone else sees approved, active tutors only.
   */
  async getTutorProfile(
    tutorId: bigint,
    options: { ownPreview?: boolean } = {},
  ): Promise<TutorPublicProfileDto> {
    const tutor = await this.prisma.tutorProfile.findFirst({
      where: options.ownPreview
        ? { id: tutorId }
        : { id: tutorId, ...publicTutorWhere, user: { accountStatus: AccountStatus.ACTIVE } },
      select: {
        id: true,
        displayName: true,
        bio: true,
        teachingExperienceYears: true,
        teachingExperience: true,
        photoFile: { select: { storageKey: true } },
        subjects: { select: { subject: true }, where: { subject: { isActive: true } } },
        socialLinks: { select: { platform: true, url: true }, orderBy: { platform: 'asc' } },
        qualifications: { select: qualificationPublicSelect, orderBy: { sortOrder: 'asc' } },
        achievements: {
          select: { id: true, title: true, description: true, achievedYear: true },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    if (!tutor) throw AppException.notFound('We could not find that tutor.');

    const courses = await this.prisma.course.findMany({
      where: { tutorId, ...catalogueCourseWhere },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      select: courseCardSelect,
    });
    const qualifications = tutor.qualifications.map(toPublicQualification);
    return toDto(TutorPublicProfileDto, {
      id: tutor.id,
      displayName: tutor.displayName,
      bio: tutor.bio,
      teachingExperienceYears: tutor.teachingExperienceYears,
      teachingExperience: tutor.teachingExperience,
      photoUrl: await this.mediaUrls.viewUrl(tutor.photoFile),
      isVerified: qualifications.some((qualification) => qualification.isVerified),
      subjects: tutor.subjects.map((link) => link.subject),
      socialLinks: tutor.socialLinks,
      qualifications,
      achievements: tutor.achievements,
      courses: await this.cards.toCards(courses),
    });
  }

  /** Free preview lesson of a published course, for anyone (T-STR-07). */
  async getFreePreviewPlayback(lessonId: bigint): Promise<PlaybackDto> {
    const lesson = await this.prisma.lesson.findFirst({
      where: {
        id: lessonId,
        isFreePreview: true,
        ...studentVisibleLessonWhere,
        subunit: { unit: { course: catalogueCourseWhere } },
        video: playableVideoWhere,
      },
      select: { video: { select: playableVideoSelect } },
    });
    if (!lesson?.video)
      throw AppException.notFound('This lesson is not available as a free preview.');
    return this.playback.createPlayback(lesson.video);
  }

  private get quizSummarySelect() {
    return {
      id: true,
      title: true,
      isRequired: true,
      lessonId: true,
      _count: { select: { questions: { where: { archivedAt: null } } } },
    } satisfies Prisma.QuizSelect;
  }

  /** Numeric refs are ids, anything else a slug. */
  private courseRefWhere(ref: string): Prisma.CourseWhereInput {
    if (isBigIntId(ref)) return { id: BigInt(ref) };
    if (ref.length > 160) throw AppException.notFound('We could not find that course.');
    return { slug: ref };
  }

  /** Catalogue courses, plus unpublished courses the signed-in student is enrolled in (DESIGN A8). */
  private viewableCourseWhere(user: AuthUser | undefined): Prisma.CourseWhereInput {
    return user?.role === Role.STUDENT
      ? { OR: [catalogueCourseWhere, studentStudyableCourseWhere(user.id)] }
      : catalogueCourseWhere;
  }

  private async isEnrolled(courseId: bigint, user: AuthUser | undefined): Promise<boolean> {
    if (user?.role !== Role.STUDENT) return false;
    const enrolment = await this.prisma.enrolment.findUnique({
      where: { studentId_courseId: { studentId: user.id, courseId } },
      select: { status: true },
    });
    return enrolment?.status === EnrolmentStatus.ACTIVE;
  }

  private ratingSummary(stats: CourseRatingStats | null): RatingSummaryDto {
    const counts = stats
      ? [stats.star5Count, stats.star4Count, stats.star3Count, stats.star2Count, stats.star1Count]
      : [0, 0, 0, 0, 0];
    return toDto(RatingSummaryDto, {
      average: decimalToNumber(stats?.averageRating) ?? 0,
      count: stats?.ratingCount ?? 0,
      distribution: counts.map((count, index) => ({ stars: 5 - index, count })),
    });
  }

  /**
   * Every word of the search must be found somewhere in the course (S-CAT-03):
   * title, descriptions, subject (Sinhala or English name), tutor, exam year,
   * medium, or unit/subunit/lesson and syllabus titles. Words may come from
   * different places, so "Physics යාන්ත්‍ර" or "mechanics 2027" find a course.
   * Text is compared without the Sinhala joiners some keyboards add, and
   * short subject names ("maths") match the full ones. The whole term may
   * also match the full-text index (`simple` config: no stemming, Sinhala-safe).
   */
  private searchCondition(term: string): Prisma.Sql {
    const words = searchWords(term);
    const fullText = Prisma.sql`c.search_vector @@ plainto_tsquery('simple', ${term})`;
    if (words.length === 0) return fullText;
    const everyWord = Prisma.join(
      words.map((alternatives) => this.wordCondition(alternatives)),
      ' AND ',
    );
    return Prisma.sql`(${fullText} OR (${everyWord}))`;
  }

  /** One search word (or any of its alternatives) found anywhere in the course. */
  private wordCondition(alternatives: string[]): Prisma.Sql {
    // Compared without joiners on both sides; ILIKE ignores case.
    const plain = (column: Prisma.Sql) => Prisma.sql`translate(${column}, ${SINHALA_JOINERS}, '')`;
    const matches = (pattern: string) => Prisma.sql`(
      ${plain(Prisma.sql`c.title`)} ILIKE ${pattern}
      OR ${plain(Prisma.sql`coalesce(c.short_description, '')`)} ILIKE ${pattern}
      OR ${plain(Prisma.sql`coalesce(c.full_description, '')`)} ILIKE ${pattern}
      OR ${plain(Prisma.sql`t.display_name`)} ILIKE ${pattern}
      OR c.target_exam_year::text ILIKE ${pattern}
      OR c.medium::text ILIKE ${pattern}
      OR EXISTS (
        SELECT 1 FROM subjects sj
        WHERE sj.subject_id = c.subject_id
          AND (sj.name_en ILIKE ${pattern} OR ${plain(Prisma.sql`sj.name_si`)} ILIKE ${pattern}
               OR replace(sj.code, '_', ' ') ILIKE ${pattern})
      )
      OR EXISTS (
        SELECT 1
        FROM course_units u
        LEFT JOIN syllabus_units su ON su.syllabus_unit_id = u.syllabus_unit_id
        LEFT JOIN course_subunits s ON s.unit_id = u.unit_id
        LEFT JOIN syllabus_subunits ss ON ss.syllabus_subunit_id = s.syllabus_subunit_id
        LEFT JOIN lessons l ON l.subunit_id = s.subunit_id AND l.visibility = 'ready'
        WHERE u.course_id = c.course_id
          AND (${plain(Prisma.sql`u.title`)} ILIKE ${pattern}
               OR ${plain(Prisma.sql`s.title`)} ILIKE ${pattern}
               OR ${plain(Prisma.sql`l.title`)} ILIKE ${pattern}
               OR ${plain(Prisma.sql`su.title_si`)} ILIKE ${pattern}
               OR su.title_en ILIKE ${pattern}
               OR ${plain(Prisma.sql`ss.title_si`)} ILIKE ${pattern}
               OR ss.title_en ILIKE ${pattern})
      )
    )`;
    const exact = alternatives.map((word) => matches(`%${escapeLikePattern(word)}%`));
    const anyAlternative = Prisma.join([...exact, ...this.fuzzyConditions(alternatives)], ' OR ');
    return Prisma.sql`(${anyAlternative})`;
  }

  /**
   * Close matches against `courses.search_text` (CourseSearchIndexService):
   * Singlish spellings ("bauthika" for භෞතික) through the loose Latin sound,
   * and small spelling mistakes ("phisics") through trigram similarity.
   * Only for words of letters long enough to compare safely.
   */
  private fuzzyConditions(alternatives: string[]): Prisma.Sql[] {
    const conditions: Prisma.Sql[] = [];
    alternatives.forEach((word, index) => {
      const latin = isLatinWord(word);
      const sound = latin ? looseSpelling(word) : '';
      if (word.length >= MIN_SOUND_WORD && sound.length >= MIN_SOUND_WORD) {
        // The whole word, by sound ("bauthika" finds "bhauthika", not a word that only starts like it).
        conditions.push(Prisma.sql`c.search_text ~ ${`\\m${sound}\\M`}`);
      }
      // Spelling mistakes: only for what the student typed (not the names a
      // short word stands for), and only for words long enough to compare.
      if (index > 0 || word.length < MIN_FUZZY_WORD) return;
      if (latin) {
        conditions.push(
          Prisma.sql`word_similarity(${sound}, c.search_text) >= ${FUZZY_LATIN_THRESHOLD}`,
          Prisma.sql`word_similarity(${word}, c.search_text) >= ${FUZZY_LATIN_THRESHOLD}`,
        );
      } else if (/^[\p{L}\p{M}]+$/u.test(word)) {
        conditions.push(
          Prisma.sql`word_similarity(${word}, c.search_text) >= ${FUZZY_SINHALA_THRESHOLD}`,
        );
      }
    });
    return conditions;
  }
}
