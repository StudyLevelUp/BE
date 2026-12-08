import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { TutorApprovalStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { Role } from '../authorization/role';
import { APPROVED_TUTOR_ONLY_KEY } from '../decorators/auth.decorators';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

/**
 * @ApprovedTutorOnly(): T-AUTH-06. Reads the live approval status from the
 * database rather than the token claim, so an approval or suspension takes
 * effect immediately instead of after the 15-minute access-token lifetime.
 */
@Injectable()
export class TutorApprovedGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<boolean | undefined>(
      APPROVED_TUTOR_ONLY_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required) return true;

    const user = context.switchToHttp().getRequest<Request>().user;
    if (!user || user.role !== Role.TUTOR) {
      throw AppException.forbidden(ErrorCode.PERMISSION_DENIED, 'Only tutors can do this.');
    }
    const profile = await this.prisma.tutorProfile.findUnique({
      where: { id: user.id },
      select: { approvalStatus: true },
    });
    if (profile?.approvalStatus !== TutorApprovalStatus.APPROVED) {
      throw AppException.forbidden(
        ErrorCode.TUTOR_NOT_APPROVED,
        'Your tutor account is waiting for approval by the team. You can keep editing drafts, but you cannot submit or publish yet.',
      );
    }
    return true;
  }
}
