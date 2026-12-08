import { Injectable, Logger } from '@nestjs/common';
import { PageDto } from '../../common/dto/pagination.dto';
import { toDto, toDtos } from '../../common/serialization/serialization';
import type { Prisma } from '../../generated/prisma/client';
import { TutorApprovalStatus, VerificationStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import type { TutorInviteResponseDto } from '../auth/dto/auth-response.dto';
import { TutorInviteService } from '../auth/tutor-invite.service';
import type { QualificationDto } from '../qualifications/dto/qualification.dto';
import { QualificationsService } from '../qualifications/qualifications.service';
import { TutorsService } from '../tutors/tutors.service';
import {
  BackofficeCourseRefDto,
  BackofficeTutorDto,
  BackofficeTutorSummaryDto,
  type TutorListQueryDto,
  type VerificationDecision,
} from './dto/backoffice.dto';

/**
 * Tutor administration (§8.6): invitations, approval and suspension,
 * qualification verification. Actions are logged with ids only, never with
 * e-mail addresses.
 */
@Injectable()
export class BackofficeTutorsService {
  private readonly logger = new Logger(BackofficeTutorsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly invites: TutorInviteService,
    private readonly tutors: TutorsService,
    private readonly qualifications: QualificationsService,
  ) {}

  /** The team sends the returned single-use link to the tutor themselves (no e-mail service). */
  async invite(adminId: bigint, email: string): Promise<TutorInviteResponseDto> {
    const invite = await this.invites.createInvite(email);
    this.logger.log(`Tutor invite issued for user ${invite.userId} by admin ${adminId}`);
    return invite;
  }

  async list(query: TutorListQueryDto): Promise<PageDto<BackofficeTutorSummaryDto>> {
    const where: Prisma.TutorProfileWhereInput = query.approvalStatus
      ? { approvalStatus: query.approvalStatus }
      : {};
    const [total, rows] = await Promise.all([
      this.prisma.tutorProfile.count({ where }),
      this.prisma.tutorProfile.findMany({
        where,
        // Oldest pending first is the natural approval queue.
        orderBy: [
          { createdAt: query.approvalStatus === TutorApprovalStatus.PENDING ? 'asc' : 'desc' },
          { id: 'asc' },
        ],
        skip: query.skip,
        take: query.pageSize,
        select: {
          id: true,
          fullName: true,
          displayName: true,
          approvalStatus: true,
          approvedAt: true,
          createdAt: true,
          user: { select: { email: true } },
          _count: { select: { courses: true, qualifications: true } },
        },
      }),
    ]);
    const pending = await this.prisma.tutorQualification.groupBy({
      by: ['tutorId'],
      where: {
        tutorId: { in: rows.map((row) => row.id) },
        verificationStatus: VerificationStatus.PENDING,
      },
      _count: { _all: true },
    });
    const pendingByTutor = new Map(pending.map((row) => [row.tutorId, row._count._all]));
    return PageDto.of(
      rows.map((row) =>
        toDto(BackofficeTutorSummaryDto, {
          id: row.id,
          email: row.user.email ?? '',
          fullName: row.fullName,
          displayName: row.displayName,
          approvalStatus: row.approvalStatus,
          approvedAt: row.approvedAt,
          createdAt: row.createdAt,
          courseCount: row._count.courses,
          qualificationCount: row._count.qualifications,
          pendingQualificationCount: pendingByTutor.get(row.id) ?? 0,
        }),
      ),
      query,
      total,
    );
  }

  async detail(tutorId: bigint): Promise<BackofficeTutorDto> {
    const [profile, qualifications, courses] = await Promise.all([
      this.tutors.getProfile(tutorId),
      this.qualifications.list(tutorId),
      this.prisma.course.findMany({
        where: { tutorId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, title: true, status: true },
      }),
    ]);
    return toDto(BackofficeTutorDto, {
      profile,
      qualifications,
      courses: toDtos(BackofficeCourseRefDto, courses),
    });
  }

  /**
   * T-AUTH-06: approved tutors can submit and publish. Also reinstates a
   * suspended tutor. Takes effect at once (the guard reads the database).
   */
  async approve(adminId: bigint, tutorId: bigint): Promise<BackofficeTutorDto> {
    await this.prisma.tutorProfile.update({
      where: { id: tutorId },
      data: { approvalStatus: TutorApprovalStatus.APPROVED, approvedAt: new Date() },
    });
    this.logger.log(`Tutor ${tutorId} approved by admin ${adminId}`);
    return this.detail(tutorId);
  }

  /**
   * Suspension hides the tutor's courses and public profile from the
   * catalogue and blocks submitting and publishing (A27). The tutor can still
   * sign in and see their work; enrolled students keep access.
   */
  async suspend(adminId: bigint, tutorId: bigint): Promise<BackofficeTutorDto> {
    await this.prisma.tutorProfile.update({
      where: { id: tutorId },
      data: { approvalStatus: TutorApprovalStatus.SUSPENDED },
    });
    this.logger.log(`Tutor ${tutorId} suspended by admin ${adminId}`);
    return this.detail(tutorId);
  }

  /** T-QUA-07: the verified badge. */
  async verifyQualification(
    adminId: bigint,
    qualificationId: bigint,
    status: VerificationDecision,
  ): Promise<QualificationDto> {
    const qualification = await this.qualifications.setVerification(qualificationId, status);
    this.logger.log(`Qualification ${qualificationId} marked ${status} by admin ${adminId}`);
    return qualification;
  }
}
