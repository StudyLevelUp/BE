import { describe, expect, it } from 'vitest';
import { CourseStatus } from '../../generated/prisma/enums';
import {
  type CourseAction,
  courseTransition,
  type TransitionContext,
} from './course-status.machine';

const fresh: TransitionContext = { wasPublished: false, requiresReview: false };
const published: TransitionContext = { wasPublished: true, requiresReview: false };
const needsReview: TransitionContext = { wasPublished: true, requiresReview: true };

const ALL_STATUSES = Object.values(CourseStatus);
const ALL_ACTIONS: CourseAction[] = [
  'submit',
  'withdraw',
  'unpublish',
  'republish',
  'approve',
  'requestChanges',
  'reject',
];

function target(from: CourseStatus, action: CourseAction, context: TransitionContext) {
  const result = courseTransition(from, action, context);
  return result.ok ? result.to : null;
}

describe('courseTransition', () => {
  it.each([
    [CourseStatus.DRAFT, 'submit', fresh, CourseStatus.SUBMITTED],
    [CourseStatus.CHANGES_REQUESTED, 'submit', fresh, CourseStatus.SUBMITTED],
    [CourseStatus.UNPUBLISHED, 'submit', needsReview, CourseStatus.SUBMITTED],
    [CourseStatus.SUBMITTED, 'withdraw', fresh, CourseStatus.DRAFT],
    [CourseStatus.SUBMITTED, 'withdraw', published, CourseStatus.UNPUBLISHED],
    [CourseStatus.PUBLISHED, 'unpublish', published, CourseStatus.UNPUBLISHED],
    [CourseStatus.UNPUBLISHED, 'republish', published, CourseStatus.PUBLISHED],
    [CourseStatus.SUBMITTED, 'approve', fresh, CourseStatus.PUBLISHED],
    [CourseStatus.SUBMITTED, 'approve', needsReview, CourseStatus.PUBLISHED],
    [CourseStatus.SUBMITTED, 'requestChanges', fresh, CourseStatus.CHANGES_REQUESTED],
    [CourseStatus.SUBMITTED, 'reject', fresh, CourseStatus.DRAFT],
    [CourseStatus.SUBMITTED, 'reject', published, CourseStatus.UNPUBLISHED],
  ] as const)('%s --%s--> %s', (from, action, context, expected) => {
    expect(courseTransition(from, action, context)).toEqual({ ok: true, to: expected });
  });

  it('never sends a course students have studied back to DRAFT', () => {
    for (const action of ALL_ACTIONS) {
      for (const from of ALL_STATUSES) {
        expect(target(from, action, published)).not.toBe(CourseStatus.DRAFT);
        expect(target(from, action, needsReview)).not.toBe(CourseStatus.DRAFT);
      }
    }
  });

  it('refuses to submit an unpublished course without structural changes', () => {
    const result = courseTransition(CourseStatus.UNPUBLISHED, 'submit', published);
    expect(result.ok).toBe(false);
  });

  it('refuses to republish an unpublished course that needs a review', () => {
    const result = courseTransition(CourseStatus.UNPUBLISHED, 'republish', needsReview);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('Submit it for review');
  });

  it('refuses submitting twice and submitting a published course', () => {
    expect(courseTransition(CourseStatus.SUBMITTED, 'submit', fresh)).toEqual({
      ok: false,
      reason: 'This course is already waiting for review.',
    });
    expect(courseTransition(CourseStatus.PUBLISHED, 'submit', published).ok).toBe(false);
  });

  it('only lets the review actions act on a SUBMITTED course', () => {
    for (const action of ['approve', 'requestChanges', 'reject', 'withdraw'] as const) {
      for (const from of ALL_STATUSES.filter((s) => s !== CourseStatus.SUBMITTED)) {
        expect(courseTransition(from, action, published).ok).toBe(false);
      }
    }
  });

  it('only unpublishes a PUBLISHED course and only republishes an UNPUBLISHED one', () => {
    for (const from of ALL_STATUSES) {
      expect(courseTransition(from, 'unpublish', published).ok).toBe(
        from === CourseStatus.PUBLISHED,
      );
      expect(courseTransition(from, 'republish', published).ok).toBe(
        from === CourseStatus.UNPUBLISHED,
      );
    }
  });

  it('gives every refusal a message for the tutor', () => {
    for (const action of ALL_ACTIONS) {
      for (const from of ALL_STATUSES) {
        const result = courseTransition(from, action, fresh);
        if (!result.ok) expect(result.reason.length).toBeGreaterThan(10);
      }
    }
  });
});
