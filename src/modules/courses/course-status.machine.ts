import { CourseStatus } from '../../generated/prisma/enums';

/**
 * Course status transitions (T-PUB-01..05), as an explicit table. Tutors:
 * submit, withdraw, unpublish, republish. Back office (Phase 6): approve,
 * requestChanges, reject. Anything not listed is refused with 409
 * COURSE_INVALID_STATUS_TRANSITION.
 *
 *   DRAFT ──submit──▶ SUBMITTED ──approve──▶ PUBLISHED ◀─republish─┐
 *     ▲                 │  │ └─requestChanges─▶ CHANGES_REQUESTED  │
 *     └─withdraw/reject─┘  │                      └─submit─▶ ...    │
 *                          └─(was published) withdraw/reject─▶ UNPUBLISHED
 *   PUBLISHED ──unpublish──▶ UNPUBLISHED ──submit (requires review)──▶ SUBMITTED
 */
export type CourseAction =
  'submit' | 'withdraw' | 'unpublish' | 'republish' | 'approve' | 'requestChanges' | 'reject';

export interface TransitionContext {
  /** The course has been published before (`published_at` is set). */
  wasPublished: boolean;
  /** A structural change since it was unpublished needs a new review (A7). */
  requiresReview: boolean;
}

export type TransitionResult = { ok: true; to: CourseStatus } | { ok: false; reason: string };

const refuse = (reason: string): TransitionResult => ({ ok: false, reason });
const to = (status: CourseStatus): TransitionResult => ({ ok: true, to: status });

/** Where a review that ends without publishing leaves the course. */
function backFromReview(context: TransitionContext): CourseStatus {
  // A course students have studied never goes back to DRAFT (A41).
  return context.wasPublished ? CourseStatus.UNPUBLISHED : CourseStatus.DRAFT;
}

export function courseTransition(
  from: CourseStatus,
  action: CourseAction,
  context: TransitionContext,
): TransitionResult {
  switch (action) {
    case 'submit':
      if (from === CourseStatus.DRAFT || from === CourseStatus.CHANGES_REQUESTED) {
        return to(CourseStatus.SUBMITTED);
      }
      if (from === CourseStatus.UNPUBLISHED) {
        return context.requiresReview
          ? to(CourseStatus.SUBMITTED)
          : refuse('This course has no changes that need review. Publish it again directly.');
      }
      return refuse(
        from === CourseStatus.SUBMITTED
          ? 'This course is already waiting for review.'
          : 'A published course cannot be submitted. Unpublish it first to make changes.',
      );

    case 'withdraw':
      return from === CourseStatus.SUBMITTED
        ? to(backFromReview(context))
        : refuse('Only a course that is waiting for review can be withdrawn.');

    case 'unpublish':
      return from === CourseStatus.PUBLISHED
        ? to(CourseStatus.UNPUBLISHED)
        : refuse('Only a published course can be unpublished.');

    case 'republish':
      if (from !== CourseStatus.UNPUBLISHED)
        return refuse('Only an unpublished course can be published again.');
      return context.requiresReview
        ? refuse(
            'This course has structural changes. Submit it for review before it can be published again.',
          )
        : to(CourseStatus.PUBLISHED);

    case 'approve':
      return from === CourseStatus.SUBMITTED
        ? to(CourseStatus.PUBLISHED)
        : refuse('Only a submitted course can be approved.');

    case 'requestChanges':
      return from === CourseStatus.SUBMITTED
        ? to(CourseStatus.CHANGES_REQUESTED)
        : refuse('Only a submitted course can be sent back for changes.');

    case 'reject':
      return from === CourseStatus.SUBMITTED
        ? to(backFromReview(context))
        : refuse('Only a submitted course can be rejected.');
  }
}
