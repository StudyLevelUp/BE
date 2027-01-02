import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto } from '../../common/serialization/serialization';
import { normalizeEmail } from '../../common/utils/contact';
import { generateOpaqueToken, hmacSha256, type HashBytes } from '../../common/utils/crypto';
import type { AppConfig } from '../../config/app-config';
import type { AppConfigService } from '../../config/config.module';
import {
  AccountStatus,
  TokenPurpose,
  TutorApprovalStatus,
  UserRole,
} from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { tutorInviteMail } from '../mail/mail-templates';
import { MailService } from '../mail/mail.service';
import type { AcceptInviteDto } from './dto/auth-request.dto';
import { TutorInviteResponseDto } from './dto/auth-response.dto';
import { PasswordService } from './password/password.service';
import { SessionService, type ClientMeta, type IssuedTokens } from './sessions/session.service';

/**
 * Tutor onboarding by invitation (T-AUTH-01). The back office creates an
 * `invited` tutor account plus a single-use token (hashed, 7 days). The link
 * is emailed to the tutor and also returned, in case the email fails.
 */
@Injectable()
export class TutorInviteService {
  private readonly auth: AppConfig['auth'];
  private readonly logger = new Logger(TutorInviteService.name);
  private readonly apps: AppConfig['apps'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.auth = config.get('auth', { infer: true });
    this.apps = config.get('apps', { infer: true });
  }

  /** Creates (or re-issues) an invitation. Re-inviting invalidates the previous link. */
  async createInvite(rawEmail: string): Promise<TutorInviteResponseDto> {
    const email = normalizeEmail(rawEmail);
    const token = generateOpaqueToken(32);
    const expiresAt = new Date(Date.now() + this.auth.tutorInviteTtlDays * 86_400_000);

    const userId = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { email },
        select: { id: true, role: true, accountStatus: true },
      });
      if (
        existing &&
        !(existing.role === UserRole.TUTOR && existing.accountStatus === AccountStatus.INVITED)
      ) {
        throw AppException.conflict(
          ErrorCode.ACCOUNT_ALREADY_EXISTS,
          'An account with this email already exists.',
        );
      }
      const user =
        existing ??
        (await tx.user.create({
          data: { role: UserRole.TUTOR, email, accountStatus: AccountStatus.INVITED },
          select: { id: true },
        }));
      await tx.authToken.deleteMany({
        where: { userId: user.id, purpose: TokenPurpose.TUTOR_INVITE, consumedAt: null },
      });
      await tx.authToken.create({
        data: {
          userId: user.id,
          purpose: TokenPurpose.TUTOR_INVITE,
          tokenHash: this.inviteHash(token),
          expiresAt,
        },
      });
      return user.id;
    });

    const inviteUrl = `${this.apps.tutorAppUrl}/accept-invite?token=${token}`;
    const emailSent = await this.sendInvite(userId, email, inviteUrl, expiresAt);
    return toDto(TutorInviteResponseDto, { userId, email, inviteUrl, expiresAt, emailSent });
  }

  /** The invitation stays valid when the email fails: the team still has the link. */
  private async sendInvite(
    userId: bigint,
    email: string,
    inviteUrl: string,
    expiresAt: Date,
  ): Promise<boolean> {
    try {
      await this.mail.send(tutorInviteMail(email, inviteUrl, expiresAt, this.apps.studentAppUrl));
      return true;
    } catch (error) {
      this.logger.error({ err: error, userId }, 'Tutor invitation was not emailed');
      return false;
    }
  }

  /** Sets the password, activates the account, creates the (pending) tutor profile. */
  async acceptInvite(dto: AcceptInviteDto, meta: ClientMeta): Promise<IssuedTokens> {
    const now = new Date();
    const invite = await this.prisma.authToken.findUnique({
      where: { tokenHash: this.inviteHash(dto.token) },
      select: {
        id: true,
        purpose: true,
        consumedAt: true,
        expiresAt: true,
        user: { select: { id: true, role: true, accountStatus: true, email: true } },
      },
    });
    if (
      !invite ||
      invite.purpose !== TokenPurpose.TUTOR_INVITE ||
      invite.consumedAt !== null ||
      invite.expiresAt <= now ||
      invite.user.role !== UserRole.TUTOR ||
      invite.user.accountStatus !== AccountStatus.INVITED
    ) {
      throw this.invalidInvite();
    }

    this.passwords.assertStrong(dto.password, [invite.user.email ?? undefined, dto.fullName]);
    const passwordHash = await this.passwords.hash(dto.password);
    const userId = invite.user.id;

    return this.prisma.$transaction(async (tx) => {
      const consumed = await tx.authToken.updateMany({
        where: { id: invite.id, consumedAt: null },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) throw this.invalidInvite();

      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash,
          accountStatus: AccountStatus.ACTIVE,
          emailVerifiedAt: now,
          lastLoginAt: now,
        },
      });
      await tx.tutorProfile.create({
        data: {
          id: userId,
          fullName: dto.fullName,
          displayName: (dto.displayName ?? dto.fullName).slice(0, 80),
          contactEmail: invite.user.email,
          approvalStatus: TutorApprovalStatus.PENDING,
        },
      });
      return this.sessions.startSession(
        { id: userId, role: UserRole.TUTOR, tutorStatus: TutorApprovalStatus.PENDING },
        dto.rememberMe ?? false,
        meta,
        tx,
      );
    });
  }

  private inviteHash(token: string): HashBytes {
    return hmacSha256(this.auth.tokenHashSecret, `tutor-invite:${token}`);
  }

  private invalidInvite(): AppException {
    return AppException.badRequest(
      ErrorCode.AUTH_INVITE_INVALID,
      'This invitation link is invalid, already used or expired. Please ask the team for a new one.',
    );
  }
}
