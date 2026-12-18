import { Injectable, Logger } from '@nestjs/common';
import { catalogueCourseWhere } from '../../common/authorization/visibility';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto } from '../../common/serialization/serialization';
import { Prisma } from '../../generated/prisma/client';
import { CourseStatus, EnrolmentStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { CoursePricingService } from '../pricing/course-pricing.service';
import { CourseCompletionService } from '../progress/course-completion.service';
import { EnrolmentDto } from './dto/enrolment.dto';

const enrolmentSelect = {
  id: true,
  courseId: true,
  status: true,
  enrolledAt: true,
  unenrolledAt: true,
  completedAt: true,
} satisfies Prisma.EnrolmentSelect;

export interface EnrolResult {
  enrolment: EnrolmentDto;
  /** False when the student was already enrolled (or re-enrolled): 200 instead of 201. */
  created: boolean;
}

/**
 * Free enrolment (S-ENR-01..04): idempotent enrol, unenrol, re-enrol. A paid
 * course is bought with an order instead (pricing module); a student who
 * already had an enrolment may always re-enrol.
 */
@Injectable()
export class EnrolmentsService {
  private readonly logger = new Logger(EnrolmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly completion: CourseCompletionService,
    private readonly pricing: CoursePricingService,
  ) {}

  /**
   * Enrols the student in a published course. Enrolling twice returns the
   * existing enrolment. Re-enrolling after unenrolling reactivates the same
   * row, so earlier progress and quiz results come back, and completion is
   * recomputed in the same transaction.
   */
  async enrol(studentId: bigint, courseId: bigint): Promise<EnrolResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.enrolment.findUnique({
          where: { studentId_courseId: { studentId, courseId } },
          select: { ...enrolmentSelect, course: { select: { status: true } } },
        });
        if (existing?.status === EnrolmentStatus.ACTIVE) {
          const { course, ...enrolment } = existing;
          if (
            course.status === CourseStatus.PUBLISHED ||
            course.status === CourseStatus.UNPUBLISHED
          ) {
            return { enrolment: toDto(EnrolmentDto, enrolment), created: false };
          }
        }

        const course = await tx.course.findFirst({
          where: { id: courseId, ...catalogueCourseWhere },
          select: { id: true },
        });
        if (!course) {
          if (existing?.course.status === CourseStatus.UNPUBLISHED) {
            throw AppException.conflict(
              ErrorCode.COURSE_NOT_ENROLLABLE,
              'This course is not accepting enrolments at the moment.',
            );
          }
          throw AppException.notFound('We could not find that course.');
        }

        if (!existing && (await this.pricing.isPaid(courseId, tx))) {
          throw AppException.conflict(
            ErrorCode.COURSE_REQUIRES_PURCHASE,
            'This course is paid. Buy it to enrol.',
          );
        }

        if (existing) {
          await tx.enrolment.update({
            where: { id: existing.id },
            data: { status: EnrolmentStatus.ACTIVE, unenrolledAt: null },
          });
          await this.completion.recompute(existing.id, tx);
          const reactivated = await tx.enrolment.findUniqueOrThrow({
            where: { id: existing.id },
            select: enrolmentSelect,
          });
          return { enrolment: toDto(EnrolmentDto, reactivated), created: false };
        }

        const created = await tx.enrolment.create({
          data: { studentId, courseId },
          select: enrolmentSelect,
        });
        return { enrolment: toDto(EnrolmentDto, created), created: true };
      });
    } catch (error) {
      // Two enrol requests at once: the loser hits the unique constraint.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        this.logger.debug({ courseId: courseId.toString() }, 'Concurrent enrolment resolved');
        const enrolment = await this.prisma.enrolment.findUniqueOrThrow({
          where: { studentId_courseId: { studentId, courseId } },
          select: enrolmentSelect,
        });
        return { enrolment: toDto(EnrolmentDto, enrolment), created: false };
      }
      throw error;
    }
  }

  /** S-ENR-04: leaves the course; progress is kept in case the student comes back. */
  async unenrol(studentId: bigint, courseId: bigint): Promise<EnrolmentDto> {
    const updated = await this.prisma.enrolment.updateMany({
      where: { studentId, courseId, status: EnrolmentStatus.ACTIVE },
      data: { status: EnrolmentStatus.UNENROLLED, unenrolledAt: new Date() },
    });
    if (updated.count === 0) throw AppException.notFound('You are not enrolled in this course.');
    const enrolment = await this.prisma.enrolment.findUniqueOrThrow({
      where: { studentId_courseId: { studentId, courseId } },
      select: enrolmentSelect,
    });
    return toDto(EnrolmentDto, enrolment);
  }
}
