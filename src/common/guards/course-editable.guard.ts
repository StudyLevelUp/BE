import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { CourseStatus } from '../../generated/prisma/enums';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { COURSE_EDIT_KEY, type CourseEditKind } from '../decorators/resource.decorators';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

export type CourseEditDecision =
  'allow' | 'allow-and-flag-review' | 'locked-for-review' | 'structure-locked';

/**
 * Pure rule table (T-PUB-02, T-PUB-05), shared with unit tests:
 * - SUBMITTED: read-only while the team reviews it.
 * - PUBLISHED: typo-level text edits only; restructuring needs unpublishing.
 * - UNPUBLISHED: anything, but structural edits require a new review.
 * - DRAFT / CHANGES_REQUESTED: anything.
 */
export function decideCourseEdit(status: CourseStatus, kind: CourseEditKind): CourseEditDecision {
  switch (status) {
    case CourseStatus.SUBMITTED:
      return 'locked-for-review';
    case CourseStatus.PUBLISHED:
      return kind === 'text' ? 'allow' : 'structure-locked';
    case CourseStatus.UNPUBLISHED:
      return kind === 'structure' ? 'allow-and-flag-review' : 'allow';
    case CourseStatus.DRAFT:
    case CourseStatus.CHANGES_REQUESTED:
      return 'allow';
  }
}

/**
 * Applies the rule table to a course. Used by CourseEditableGuard for routes
 * whose kind is fixed, and by services when the kind depends on the fields
 * sent (e.g. a quiz's title is text, its pass mark is structure).
 */
@Injectable()
export class CourseEditPolicy {
  constructor(private readonly prisma: PrismaService) {}

  async assertEditable(
    courseId: bigint,
    kind: CourseEditKind,
    db: PrismaTx = this.prisma,
  ): Promise<void> {
    const course = await db.course.findUniqueOrThrow({
      where: { id: courseId },
      select: { status: true, requiresReview: true },
    });
    switch (decideCourseEdit(course.status, kind)) {
      case 'allow':
        return;
      case 'allow-and-flag-review':
        if (!course.requiresReview) {
          await db.course.update({ where: { id: courseId }, data: { requiresReview: true } });
        }
        return;
      case 'locked-for-review':
        throw AppException.conflict(
          ErrorCode.COURSE_LOCKED_FOR_REVIEW,
          'This course is being reviewed by the team and cannot be edited right now.',
        );
      case 'structure-locked':
        throw AppException.conflict(
          ErrorCode.COURSE_STRUCTURE_LOCKED,
          'Published courses only allow small text edits. Unpublish the course to change its structure; it will then need to be reviewed again.',
        );
    }
  }
}

/** Enforces @CourseEdit(kind). Runs after OwnershipGuard, which resolves the course. */
@Injectable()
export class CourseEditableGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly policy: CourseEditPolicy,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const kind = this.reflector.getAllAndOverride<CourseEditKind | undefined>(COURSE_EDIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!kind) return true;

    const req = context.switchToHttp().getRequest<Request>();
    if (!req.ownedResource) {
      throw new Error('@CourseEdit requires @CheckOwnership on the same route');
    }
    const courseId = req.ownedResource.courseId;
    if (courseId === undefined) return true; // e.g. a video not yet attached to a course
    await this.policy.assertEditable(courseId, kind);
    return true;
  }
}
