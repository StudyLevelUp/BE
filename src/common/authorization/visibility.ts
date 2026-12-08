import type { Prisma } from '../../generated/prisma/client';
import {
  CourseStatus,
  EnrolmentStatus,
  LessonVisibility,
  QuizStatus,
  TutorApprovalStatus,
  VideoStatus,
} from '../../generated/prisma/enums';

/**
 * Reusable Prisma `where` fragments for spec §5.2: draft, submitted or not-ready
 * content is never returned to students or visitors. Query code composes
 * these instead of repeating status checks in controllers.
 */

/**
 * Courses that appear in the public catalogue: published, by a tutor who is
 * still approved (a suspended tutor's courses disappear at once).
 */
export const catalogueCourseWhere = {
  status: CourseStatus.PUBLISHED,
  tutor: { approvalStatus: TutorApprovalStatus.APPROVED },
} satisfies Prisma.CourseWhereInput;

/** Tutors whose public profile is visible. */
export const publicTutorWhere = {
  approvalStatus: TutorApprovalStatus.APPROVED,
} satisfies Prisma.TutorProfileWhereInput;

/**
 * Statuses in which an actively enrolled student keeps access (DESIGN A8):
 * every status except DRAFT. Enrolments only exist for courses that were
 * published, and the status machine never moves such a course back to DRAFT
 * (A41), so a re-review (SUBMITTED, CHANGES_REQUESTED) does not lock enrolled
 * students out. Only READY lessons and published quizzes are shown.
 */
export const ENROLLED_ACCESS_COURSE_STATUSES: CourseStatus[] = [
  CourseStatus.PUBLISHED,
  CourseStatus.UNPUBLISHED,
  CourseStatus.SUBMITTED,
  CourseStatus.CHANGES_REQUESTED,
];

/** Courses a given student may study: published or unpublished, with an active enrolment. */
export function studentStudyableCourseWhere(studentId: bigint): Prisma.CourseWhereInput {
  return {
    status: { in: ENROLLED_ACCESS_COURSE_STATUSES },
    enrolments: { some: { studentId, status: EnrolmentStatus.ACTIVE } },
  };
}

/** Lessons shown to students and visitors (T-STR-06). */
export const studentVisibleLessonWhere = {
  visibility: LessonVisibility.READY,
} satisfies Prisma.LessonWhereInput;

/** Quizzes students may see and attempt. */
export const studentVisibleQuizWhere = {
  status: QuizStatus.PUBLISHED,
} satisfies Prisma.QuizWhereInput;

/** Videos that can be streamed. */
export const playableVideoWhere = {
  status: VideoStatus.READY,
} satisfies Prisma.VideoWhereInput;
