import { Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto, toDtos } from '../../common/serialization/serialization';
import { Prisma } from '../../generated/prisma/client';
import {
  CourseStatus,
  LessonVisibility,
  QuizStatus,
  ReviewDecision,
  VideoStatus,
} from '../../generated/prisma/enums';
import { activeQuizQuestionWhere } from '../../prisma/extensions/archivable-quiz-questions.extension';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { validateQuizForPublish } from '../quizzes/quiz-rules';
import { evaluateReadiness, type ReadinessFacts } from './course-readiness';
import { type CourseAction, courseTransition } from './course-status.machine';
import { CoursesService } from './courses.service';
import { CourseSubmissionDto, ReadinessDto, type TutorCourseDto } from './dto/course.dto';

/** State-machine action for each back-office decision. */
const DECISION_ACTIONS: Readonly<Record<ReviewDecision, CourseAction>> = {
  [ReviewDecision.APPROVED]: 'approve',
  [ReviewDecision.CHANGES_REQUESTED]: 'requestChanges',
  [ReviewDecision.REJECTED]: 'reject',
};

/**
 * Publishing workflow for tutors (T-PUB-01..05). Every status change goes
 * through `courseTransition` (explicit state machine, 409 otherwise) with
 * the course row locked, so two requests cannot both move it.
 */
@Injectable()
export class CoursePublishingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly courses: CoursesService,
  ) {}

  /** T-PUB-01: the submit checklist. */
  async readiness(courseId: bigint, db: PrismaTx = this.prisma): Promise<ReadinessDto> {
    return toDto(ReadinessDto, evaluateReadiness(await this.readinessFacts(db, courseId)));
  }

  /**
   * T-PUB-02: sends the course to the team. Only approved tutors (route
   * guard), only when the checklist passes (409 COURSE_NOT_READY with the
   * failing items).
   */
  async submit(courseId: bigint): Promise<TutorCourseDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const course = await this.lockCourse(tx, courseId);
        const target = this.transition(course, 'submit');
        const readiness = evaluateReadiness(await this.readinessFacts(tx, courseId));
        if (!readiness.ready) {
          throw AppException.conflict(
            ErrorCode.COURSE_NOT_READY,
            'The course is not ready to submit yet. Complete the checklist first.',
            readiness.items.filter((item) => !item.passed),
          );
        }
        await tx.course.update({ where: { id: courseId }, data: { status: target } });
        await tx.courseSubmission.create({ data: { courseId } });
        return this.courses.get(courseId, tx);
      });
    } catch (error) {
      // course_submissions_one_pending: a concurrent submit won.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw AppException.conflict(
          ErrorCode.COURSE_INVALID_STATUS_TRANSITION,
          'This course is already waiting for review.',
        );
      }
      throw error;
    }
  }

  /** Takes a submission back before the team decides (the pending submission is removed). */
  async withdraw(courseId: bigint): Promise<TutorCourseDto> {
    return this.prisma.$transaction(async (tx) => {
      const course = await this.lockCourse(tx, courseId);
      const target = this.transition(course, 'withdraw');
      await tx.courseSubmission.deleteMany({ where: { courseId, decision: null } });
      await tx.course.update({ where: { id: courseId }, data: { status: target } });
      return this.courses.get(courseId, tx);
    });
  }

  /** T-PUB-04 / T-CRS-03: hides the course from the catalogue; enrolled students keep access. */
  async unpublish(courseId: bigint): Promise<TutorCourseDto> {
    return this.prisma.$transaction(async (tx) => {
      const course = await this.lockCourse(tx, courseId);
      const target = this.transition(course, 'unpublish');
      await tx.course.update({
        where: { id: courseId },
        data: { status: target, requiresReview: false },
      });
      return this.courses.get(courseId, tx);
    });
  }

  /**
   * T-PUB-05: an unpublished course with only text edits goes live again
   * without review; structural changes need a new submission.
   */
  async republish(courseId: bigint): Promise<TutorCourseDto> {
    return this.prisma.$transaction(async (tx) => {
      const course = await this.lockCourse(tx, courseId);
      const target = this.transition(course, 'republish');
      await tx.course.update({ where: { id: courseId }, data: { status: target } });
      return this.courses.get(courseId, tx);
    });
  }

  /**
   * The team's decision on the pending submission (§8.6, T-PUB-03).
   * Approving publishes the course (A6): the readiness checklist is checked
   * again (the tutor may have been suspended meanwhile), `published_at` is set
   * on the first publish and `requires_review` is cleared. Requesting changes
   * and rejecting need a comment, which the tutor sees in the submission
   * history.
   */
  async decide(
    courseId: bigint,
    decision: ReviewDecision,
    comment: string | null,
    reviewer: string,
  ): Promise<TutorCourseDto> {
    if (decision !== ReviewDecision.APPROVED && !comment) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Tell the tutor what to change: a comment is required.',
        [{ field: 'comment', messages: ['Required unless the course is approved.'] }],
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const course = await this.lockCourse(tx, courseId);
      const target = this.transition(course, DECISION_ACTIONS[decision]);
      const submission = await tx.courseSubmission.findFirst({
        where: { courseId, decision: null },
        select: { id: true },
      });
      if (!submission) {
        throw AppException.conflict(
          ErrorCode.COURSE_INVALID_STATUS_TRANSITION,
          'This course has no submission waiting for a decision.',
        );
      }
      if (decision === ReviewDecision.APPROVED) {
        const readiness = evaluateReadiness(await this.readinessFacts(tx, courseId));
        if (!readiness.ready) {
          throw AppException.conflict(
            ErrorCode.COURSE_NOT_READY,
            'The course no longer meets the publish checklist.',
            readiness.items.filter((item) => !item.passed),
          );
        }
      }
      const decidedAt = new Date();
      await tx.courseSubmission.update({
        where: { id: submission.id },
        data: { decision, reviewerComment: comment, reviewedBy: reviewer, decidedAt },
      });
      await tx.course.update({
        where: { id: courseId },
        data: {
          status: target,
          ...(decision === ReviewDecision.APPROVED
            ? { requiresReview: false, publishedAt: course.publishedAt ?? decidedAt }
            : {}),
        },
      });
      return this.courses.get(courseId, tx);
    });
  }

  /** Submission history with the team's comments (T-PUB-03). */
  async submissions(courseId: bigint): Promise<CourseSubmissionDto[]> {
    const rows = await this.prisma.courseSubmission.findMany({
      where: { courseId },
      orderBy: { submittedAt: 'desc' },
      select: {
        id: true,
        submittedAt: true,
        decision: true,
        reviewerComment: true,
        decidedAt: true,
      },
    });
    return toDtos(CourseSubmissionDto, rows);
  }

  private async lockCourse(tx: PrismaTx, courseId: bigint) {
    await tx.$queryRaw`SELECT 1 FROM courses WHERE course_id = ${courseId} FOR UPDATE`;
    return tx.course.findUniqueOrThrow({
      where: { id: courseId },
      select: { status: true, publishedAt: true, requiresReview: true },
    });
  }

  private transition(
    course: { status: CourseStatus; publishedAt: Date | null; requiresReview: boolean },
    action: CourseAction,
  ): CourseStatus {
    const result = courseTransition(course.status, action, {
      wasPublished: course.publishedAt !== null,
      requiresReview: course.requiresReview,
    });
    if (!result.ok)
      throw AppException.conflict(ErrorCode.COURSE_INVALID_STATUS_TRANSITION, result.reason);
    return result.to;
  }

  private async readinessFacts(db: PrismaTx, courseId: bigint): Promise<ReadinessFacts> {
    const course = await db.course.findUniqueOrThrow({
      where: { id: courseId },
      select: {
        thumbnailFileId: true,
        previewVideo: { select: { status: true } },
        tutor: {
          select: { approvalStatus: true, _count: { select: { qualifications: true } } },
        },
      },
    });
    const readyVideoLessonCount = await db.lesson.count({
      where: {
        visibility: LessonVisibility.READY,
        video: { status: VideoStatus.READY },
        subunit: { unit: { courseId } },
      },
    });
    const requiredQuizzes = await db.quiz.findMany({
      where: { courseId, isRequired: true },
      select: {
        status: true,
        questions: {
          where: activeQuizQuestionWhere,
          orderBy: { position: 'asc' },
          select: {
            questionText: true,
            imageFileId: true,
            options: { select: { optionText: true, imageFileId: true, isCorrect: true } },
          },
        },
      },
    });
    return {
      hasThumbnail: course.thumbnailFileId !== null,
      previewVideoStatus: course.previewVideo?.status ?? null,
      readyVideoLessonCount,
      requiredQuizzes: requiredQuizzes.map((quiz) => ({
        published: quiz.status === QuizStatus.PUBLISHED,
        valid:
          validateQuizForPublish(
            quiz.questions.map((question) => ({
              hasContent: Boolean(question.questionText?.trim()) || question.imageFileId !== null,
              options: question.options.map((option) => ({
                isCorrect: option.isCorrect,
                hasContent: Boolean(option.optionText?.trim()) || option.imageFileId !== null,
              })),
            })),
          ).length === 0,
      })),
      qualificationCount: course.tutor._count.qualifications,
      tutorApprovalStatus: course.tutor.approvalStatus,
    };
  }
}
