import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import { studentVisibleQuizWhere } from '../../common/authorization/visibility';
import { AppException } from '../../common/errors/app.exception';
import { toDto } from '../../common/serialization/serialization';
import { colomboDate } from '../../common/utils/dates';
import type { AppConfigService } from '../../config/config.module';
import { CompletionMethod, PpqDisplayMode, VideoStatus } from '../../generated/prisma/enums';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { PlaybackDto } from '../media/dto/playback.dto';
import { MediaUrlService } from '../media/media-url.service';
import {
  PlaybackService,
  playableVideoSelect,
  videoQualityLabel,
} from '../media/playback/playback.service';
import {
  syllabusSubunitLabelSelect,
  syllabusUnitLabel,
  syllabusUnitLabelSelect,
} from '../subjects/syllabus-labels';
import {
  isShownToStudents,
  studentVideoQuestion,
  studentVideoQuestionSelect,
} from '../video-questions/video-question-view';
import { CourseCompletionService, progressPercent } from './course-completion.service';
import { CourseStructureService, flattenLessons } from './course-structure.service';
import {
  CourseOutlineDto,
  LessonDetailDto,
  LessonProgressDto,
  ProgressHeartbeatDto,
} from './dto/player.dto';
import { lessonStatus } from './learning-status';
import { attemptRowSelect, buildQuizResults } from './quiz-results';

/** Most study time one heartbeat can credit (clients send one every 15-60 s). */
export const MAX_HEARTBEAT_CREDIT_SECONDS = 120;
/** A resume position this close to the end restarts the video next time. */
export const RESTART_NEAR_END_SECONDS = 10;

/**
 * Course player (S-PLY-*). Every method runs behind EnrolmentGuard, which
 * proved the lesson is READY, the course is studyable and the student is
 * actively enrolled; `enrolment` comes from that guard.
 */
@Injectable()
export class PlayerService {
  private readonly autocompleteThreshold: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly structure: CourseStructureService,
    private readonly completion: CourseCompletionService,
    private readonly mediaUrls: MediaUrlService,
    private readonly playback: PlaybackService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.autocompleteThreshold = config.get('learning', {
      infer: true,
    }).lessonAutocompleteThreshold;
  }

  /** Sidebar outline with per-lesson and per-quiz status (S-PLY-01, S-PLY-09). */
  async getOutline(enrolment: EnrolmentContext): Promise<CourseOutlineDto> {
    const { enrolmentId, courseId } = enrolment;
    const [course, units, quizzes, progress, attempts, enrolmentRow] = await Promise.all([
      this.prisma.course.findUniqueOrThrow({
        where: { id: courseId },
        select: { title: true, status: true },
      }),
      this.structure.loadUnits(courseId),
      this.structure.loadQuizzes(courseId),
      this.prisma.lessonProgress.findMany({
        where: { enrolmentId },
        select: {
          lessonId: true,
          completedAt: true,
          resumePositionSeconds: true,
          lastOpenedAt: true,
        },
      }),
      this.prisma.quizAttempt.findMany({ where: { enrolmentId }, select: attemptRowSelect }),
      this.prisma.enrolment.findUniqueOrThrow({
        where: { id: enrolmentId },
        select: { completedAt: true },
      }),
    ]);

    const progressByLesson = new Map(progress.map((row) => [row.lessonId, row]));
    const lessons = flattenLessons(units);
    const lessonsCompleted = lessons.filter((l) => progressByLesson.get(l.id)?.completedAt).length;
    const lastOpened = lessons
      .flatMap((lesson) => {
        const row = progressByLesson.get(lesson.id);
        return row ? [{ id: lesson.id, at: row.lastOpenedAt.getTime() }] : [];
      })
      .sort((a, b) => b.at - a.at)[0];

    return toDto(CourseOutlineDto, {
      courseId,
      title: course.title,
      courseStatus: course.status,
      progressPercent: progressPercent(lessonsCompleted, lessons.length),
      lessonsCompleted,
      lessonsTotal: lessons.length,
      completedAt: enrolmentRow.completedAt,
      currentLessonId: lastOpened?.id ?? lessons[0]?.id ?? null,
      units: units.map((unit) => ({
        ...unit,
        subunits: unit.subunits.map((subunit) => ({
          ...subunit,
          lessons: subunit.lessons.map((lesson) => {
            const row = progressByLesson.get(lesson.id);
            return {
              id: lesson.id,
              title: lesson.title,
              durationSeconds: lesson.durationSeconds,
              hasVideo: lesson.hasVideo,
              status: lessonStatus(row),
              resumePositionSeconds: row?.resumePositionSeconds ?? 0,
            };
          }),
        })),
      })),
      quizzes: buildQuizResults(quizzes, attempts),
    });
  }

  /**
   * Lesson screen. Opening a lesson records it (first/last opened), which
   * drives "continue learning" (S-CAT-07) and lesson views (T-INS-05).
   */
  async getLesson(enrolment: EnrolmentContext, lessonId: bigint): Promise<LessonDetailDto> {
    const lesson = await this.prisma.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      select: {
        id: true,
        title: true,
        description: true,
        ppqDisplayMode: true,
        subunit: {
          select: {
            id: true,
            title: true,
            syllabusSubunit: { select: syllabusSubunitLabelSelect },
            unit: {
              select: {
                id: true,
                title: true,
                syllabusUnit: { select: syllabusUnitLabelSelect },
                course: {
                  select: {
                    id: true,
                    title: true,
                    slug: true,
                    ppqDisplayMode: true,
                    questionDocument: { select: { storageKey: true, originalFilename: true } },
                  },
                },
              },
            },
          },
        },
        video: {
          select: {
            ...playableVideoSelect,
            chapters: {
              orderBy: { startSeconds: 'asc' },
              select: {
                id: true,
                startSeconds: true,
                title: true,
                syllabusSubunit: { select: syllabusSubunitLabelSelect },
              },
            },
          },
        },
        attachments: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            displayName: true,
            kind: true,
            file: {
              select: { storageKey: true, originalFilename: true, mimeType: true, sizeBytes: true },
            },
          },
        },
        pastPaperQuestions: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            paperYear: true,
            questionNumber: true,
            questionText: true,
            imageFile: { select: { storageKey: true } },
            chapter: { select: { startSeconds: true, videoId: true } },
            syllabusSubunit: { select: syllabusSubunitLabelSelect },
          },
        },
        videoQuestions: {
          orderBy: { startSeconds: 'asc' },
          select: studentVideoQuestionSelect(enrolment.enrolmentId),
        },
        quizzes: {
          where: studentVisibleQuizWhere,
          orderBy: { id: 'asc' },
          select: {
            id: true,
            title: true,
            isRequired: true,
            _count: { select: { questions: { where: { archivedAt: null } } } },
          },
        },
      },
    });

    const { unit } = lesson.subunit;
    const { course } = unit;
    const units = await this.structure.loadUnits(course.id);
    const ordered = flattenLessons(units);
    const index = ordered.findIndex((item) => item.id === lesson.id);

    const now = new Date();
    await this.prisma.lessonProgress.upsert({
      where: { enrolmentId_lessonId: { enrolmentId: enrolment.enrolmentId, lessonId } },
      create: {
        enrolmentId: enrolment.enrolmentId,
        lessonId,
        firstOpenedAt: now,
        lastOpenedAt: now,
      },
      update: { lastOpenedAt: now },
    });

    const readyVideo = lesson.video?.status === VideoStatus.READY ? lesson.video : null;
    const mode = lesson.ppqDisplayMode ?? course.ppqDisplayMode;
    const showQuestions = mode !== PpqDisplayMode.DOCUMENT;
    const showDocument = mode !== PpqDisplayMode.ON_SCREEN && course.questionDocument !== null;

    return toDto(LessonDetailDto, {
      id: lesson.id,
      title: lesson.title,
      description: lesson.description,
      course: { id: course.id, title: course.title, slug: course.slug },
      unit: { id: unit.id, title: unit.title },
      subunit: { id: lesson.subunit.id, title: lesson.subunit.title },
      syllabusLabels: [syllabusUnitLabel(unit.syllabusUnit), lesson.subunit.syllabusSubunit].filter(
        (label) => label !== null,
      ),
      video: readyVideo
        ? {
            id: readyVideo.id,
            durationSeconds: readyVideo.durationSeconds,
            qualities: readyVideo.renditions.map((r) => videoQualityLabel(r.quality)),
            thumbnailUrl: await this.mediaUrls.viewUrl(readyVideo.thumbnailFile),
          }
        : null,
      chapters: readyVideo?.chapters ?? [],
      videoQuestions: lesson.videoQuestions
        .filter((question) => isShownToStudents(question, readyVideo))
        .map(studentVideoQuestion),
      ppqDisplayMode: mode,
      pastPaperQuestions: showQuestions
        ? await Promise.all(
            lesson.pastPaperQuestions.map(async (question) => ({
              id: question.id,
              paperYear: question.paperYear,
              questionNumber: question.questionNumber,
              questionText: question.questionText,
              imageUrl: await this.mediaUrls.viewUrl(question.imageFile),
              chapterStartSeconds:
                readyVideo && question.chapter?.videoId === readyVideo.id
                  ? question.chapter.startSeconds
                  : null,
              syllabusSubunit: question.syllabusSubunit,
            })),
          )
        : [],
      questionDocument:
        showDocument && course.questionDocument
          ? {
              fileName: course.questionDocument.originalFilename,
              downloadUrl: await this.mediaUrls.downloadUrl(course.questionDocument),
            }
          : null,
      attachments: await Promise.all(
        lesson.attachments.map(async (attachment) => ({
          id: attachment.id,
          displayName: attachment.displayName,
          kind: attachment.kind,
          mimeType: attachment.file.mimeType,
          sizeBytes: Number(attachment.file.sizeBytes),
          downloadUrl: await this.mediaUrls.downloadUrl(attachment.file, attachment.displayName),
        })),
      ),
      quizzes: lesson.quizzes.map(({ _count, ...quiz }) => ({
        ...quiz,
        questionCount: _count.questions,
      })),
      previousLessonId: index > 0 ? (ordered[index - 1]?.id ?? null) : null,
      nextLessonId: index >= 0 ? (ordered[index + 1]?.id ?? null) : null,
      progress: await this.progressDto(this.prisma, enrolment.enrolmentId, lessonId),
    });
  }

  /** Signed HLS playback for the lesson's video (S-PLY-06, S-PLY-13). */
  async getPlayback(lessonId: bigint): Promise<PlaybackDto> {
    const lesson = await this.prisma.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      select: { video: { select: playableVideoSelect } },
    });
    if (!lesson.video) throw AppException.notFound('This lesson has no video.');
    return this.playback.createPlayback(lesson.video);
  }

  /**
   * Heartbeat (S-PLY-07, S-PLY-10): one idempotent upsert of the resume
   * position and the furthest position reached. When the furthest position
   * passes LESSON_AUTOCOMPLETE_THRESHOLD of the duration, the lesson
   * completes and course completion is recomputed in the same transaction.
   * `watchedSeconds` only credits study time (S-DASH-05, DESIGN A11).
   */
  async recordHeartbeat(
    enrolment: EnrolmentContext,
    studentId: bigint,
    lessonId: bigint,
    dto: ProgressHeartbeatDto,
  ): Promise<LessonProgressDto> {
    const lesson = await this.prisma.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      select: { video: { select: { status: true, durationSeconds: true } } },
    });
    const duration =
      lesson.video?.status === VideoStatus.READY ? (lesson.video.durationSeconds ?? null) : null;
    const position = duration ? Math.min(dto.positionSeconds, duration) : dto.positionSeconds;
    const resume = duration && position >= duration - RESTART_NEAR_END_SECONDS ? 0 : position;
    const credit = Math.min(dto.watchedSeconds, MAX_HEARTBEAT_CREDIT_SECONDS);
    const { enrolmentId } = enrolment;

    return this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ furthest: number; completedAt: Date | null }[]>`
        INSERT INTO lesson_progress
          (enrolment_id, lesson_id, resume_position_seconds, furthest_position_seconds)
        VALUES (${enrolmentId}, ${lessonId}, ${resume}, ${position})
        ON CONFLICT (enrolment_id, lesson_id) DO UPDATE SET
          resume_position_seconds = EXCLUDED.resume_position_seconds,
          furthest_position_seconds =
            GREATEST(lesson_progress.furthest_position_seconds, EXCLUDED.furthest_position_seconds),
          last_opened_at = now()
        RETURNING furthest_position_seconds AS furthest, completed_at AS "completedAt"`;

      if (
        row &&
        row.completedAt === null &&
        duration &&
        row.furthest >= this.autocompleteThreshold * duration
      ) {
        const completed = await tx.lessonProgress.updateMany({
          where: { enrolmentId, lessonId, completedAt: null },
          data: { completedAt: new Date(), completionMethod: CompletionMethod.AUTO_WATCH },
        });
        if (completed.count === 1) await this.completion.recompute(enrolmentId, tx);
      }

      if (credit > 0) {
        const activityDate = colomboDate();
        await tx.studyActivityDay.upsert({
          where: { studentId_activityDate: { studentId, activityDate } },
          create: { studentId, activityDate, secondsStudied: credit },
          update: { secondsStudied: { increment: credit } },
        });
      }
      return this.progressDto(tx, enrolmentId, lessonId);
    });
  }

  /** Manual "mark as complete" (S-PLY-10). Idempotent: completion is recomputed every time. */
  async markComplete(enrolment: EnrolmentContext, lessonId: bigint): Promise<LessonProgressDto> {
    const { enrolmentId } = enrolment;
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.lessonProgress.upsert({
        where: { enrolmentId_lessonId: { enrolmentId, lessonId } },
        create: {
          enrolmentId,
          lessonId,
          completedAt: now,
          completionMethod: CompletionMethod.MANUAL,
        },
        update: {},
      });
      await tx.lessonProgress.updateMany({
        where: { enrolmentId, lessonId, completedAt: null },
        data: { completedAt: now, completionMethod: CompletionMethod.MANUAL },
      });
      await this.completion.recompute(enrolmentId, tx);
      return this.progressDto(tx, enrolmentId, lessonId);
    });
  }

  /**
   * "Mark as not complete" (S-PLY-10). The lesson stays accessible
   * (S-PLY-11); a completed course stays completed (DESIGN A23).
   */
  async markIncomplete(enrolment: EnrolmentContext, lessonId: bigint): Promise<LessonProgressDto> {
    const { enrolmentId } = enrolment;
    await this.prisma.lessonProgress.updateMany({
      where: { enrolmentId, lessonId },
      data: { completedAt: null, completionMethod: null },
    });
    return this.progressDto(this.prisma, enrolmentId, lessonId);
  }

  private async progressDto(
    db: PrismaTx,
    enrolmentId: bigint,
    lessonId: bigint,
  ): Promise<LessonProgressDto> {
    const [row, enrolment] = await Promise.all([
      db.lessonProgress.findUnique({
        where: { enrolmentId_lessonId: { enrolmentId, lessonId } },
        select: {
          resumePositionSeconds: true,
          furthestPositionSeconds: true,
          completedAt: true,
          completionMethod: true,
        },
      }),
      db.enrolment.findUniqueOrThrow({ where: { id: enrolmentId }, select: { completedAt: true } }),
    ]);
    return toDto(LessonProgressDto, {
      lessonId,
      status: lessonStatus(row),
      resumePositionSeconds: row?.resumePositionSeconds ?? 0,
      furthestPositionSeconds: row?.furthestPositionSeconds ?? 0,
      completedAt: row?.completedAt ?? null,
      completionMethod: row?.completionMethod ?? null,
      courseCompleted: enrolment.completedAt !== null,
    });
  }
}
