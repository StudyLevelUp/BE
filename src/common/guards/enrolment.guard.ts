import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { EnrolmentStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ENROLLED_ACCESS_COURSE_STATUSES,
  studentVisibleLessonWhere,
  studentVisibleQuizWhere,
} from '../authorization/visibility';
import { ENROLMENT_KEY, type EnrolmentRequirement } from '../decorators/resource.decorators';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';
import { parseBigIntId } from '../utils/ids';

export type EnrolmentResourceType = 'course' | 'lesson' | 'quiz' | 'attempt';

/**
 * @RequireEnrolment(resource, param): spec §5.2. The student must be actively
 * enrolled in the (published or unpublished) course that owns the resource.
 * Hidden content (draft lessons, draft quizzes, draft/submitted courses)
 * yields 404; visible content without enrolment yields 403
 * ENROLMENT_REQUIRED so the app can offer "Enrol". Sets `req.enrolment`.
 */
@Injectable()
export class EnrolmentGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requirement = this.reflector.getAllAndOverride<EnrolmentRequirement | undefined>(
      ENROLMENT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requirement) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const user = req.user;
    if (!user) {
      throw AppException.unauthorized(ErrorCode.UNAUTHENTICATED, 'Please log in to continue.');
    }
    const rawId = req.params[requirement.param];
    if (typeof rawId !== 'string') {
      throw new Error(`@RequireEnrolment: route has no ":${requirement.param}" param`);
    }
    const id = parseBigIntId(rawId);

    if (requirement.resource === 'attempt') {
      const attempt = await this.prisma.quizAttempt.findUnique({
        where: { id },
        select: {
          enrolment: {
            select: {
              id: true,
              studentId: true,
              courseId: true,
              status: true,
              course: { select: { status: true } },
            },
          },
        },
      });
      // Someone else's attempt, or a course that is no longer visible: 404.
      if (
        !attempt ||
        attempt.enrolment.studentId !== user.id ||
        !ENROLLED_ACCESS_COURSE_STATUSES.includes(attempt.enrolment.course.status)
      ) {
        throw AppException.notFound();
      }
      if (attempt.enrolment.status !== EnrolmentStatus.ACTIVE) {
        throw AppException.forbidden(
          ErrorCode.ENROLMENT_REQUIRED,
          'Enrol in this course again to continue with its quizzes.',
        );
      }
      req.enrolment = { enrolmentId: attempt.enrolment.id, courseId: attempt.enrolment.courseId };
      return true;
    }

    const courseId = await this.resolveVisibleCourseId(requirement.resource, id);
    if (courseId === null) throw AppException.notFound();

    const enrolment = await this.prisma.enrolment.findUnique({
      where: { studentId_courseId: { studentId: user.id, courseId } },
      select: { id: true, status: true },
    });
    if (!enrolment || enrolment.status !== EnrolmentStatus.ACTIVE) {
      throw AppException.forbidden(
        ErrorCode.ENROLMENT_REQUIRED,
        'Enrol in this course to open its lessons and quizzes.',
      );
    }
    req.enrolment = { enrolmentId: enrolment.id, courseId };
    return true;
  }

  /** Course id when the resource is visible to enrolled students, else null. */
  private async resolveVisibleCourseId(
    resource: Exclude<EnrolmentResourceType, 'attempt'>,
    id: bigint,
  ): Promise<bigint | null> {
    const accessibleCourse = { status: { in: ENROLLED_ACCESS_COURSE_STATUSES } };
    switch (resource) {
      case 'course': {
        const course = await this.prisma.course.findFirst({
          where: { id, ...accessibleCourse },
          select: { id: true },
        });
        return course?.id ?? null;
      }
      case 'lesson': {
        const lesson = await this.prisma.lesson.findFirst({
          where: {
            id,
            ...studentVisibleLessonWhere,
            subunit: { unit: { course: accessibleCourse } },
          },
          select: { subunit: { select: { unit: { select: { courseId: true } } } } },
        });
        return lesson?.subunit.unit.courseId ?? null;
      }
      case 'quiz': {
        const quiz = await this.prisma.quiz.findFirst({
          where: {
            id,
            ...studentVisibleQuizWhere,
            OR: [
              { course: accessibleCourse },
              {
                lesson: {
                  ...studentVisibleLessonWhere,
                  subunit: { unit: { course: accessibleCourse } },
                },
              },
            ],
          },
          select: {
            courseId: true,
            lesson: { select: { subunit: { select: { unit: { select: { courseId: true } } } } } },
          },
        });
        return quiz?.courseId ?? quiz?.lesson?.subunit.unit.courseId ?? null;
      }
    }
  }
}
