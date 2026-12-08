import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { maskIdentifier } from '../../common/utils/contact';
import {
  constantTimeEqual,
  generateNumericCode,
  generateOpaqueToken,
  hmacSha256,
  type HashBytes,
} from '../../common/utils/crypto';
import type { AppConfig } from '../../config/app-config';
import type { AppConfigService } from '../../config/config.module';
import { AccountStatus, TokenPurpose, UserRole } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { UsersService, type LoginLookup } from '../users/users.service';
import type { ResetPasswordDto } from './dto/auth-request.dto';
import { PasswordService } from './password/password.service';
import { SessionService } from './sessions/session.service';
import { SmsService } from './sms/sms.service';

/**
 * Forgot / reset password (S-AUTH-04, T-AUTH-04).
 * - Mobile accounts get a 6-digit SMS code (max 5 attempts).
 * - Email accounts get a link token. There is no mail service in the pilot,
 *   so outside production the link is written to the log; plug email
 *   delivery into `deliverResetLink` later.
 * Tokens and codes are stored only as keyed hashes, expire after 30 minutes
 * and are single-use. A successful reset revokes every session.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);
  private readonly auth: AppConfig['auth'];
  private readonly apps: AppConfig['apps'];
  private readonly isProduction: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly sms: SmsService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.auth = config.get('auth', { infer: true });
    this.apps = config.get('apps', { infer: true });
    this.isProduction = config.get('app', { infer: true }).isProduction;
  }

  /**
   * Returns immediately; the lookup and delivery run in the background, so
   * neither the response nor its timing reveals whether the account exists.
   */
  requestReset(identifier: string): void {
    void this.processResetRequest(identifier).catch((error: unknown) => {
      this.logger.error(
        { err: error, identifier: maskIdentifier(identifier) },
        'Password reset request failed',
      );
    });
  }

  async resetPassword(dto: ResetPasswordDto): Promise<void> {
    const byLink = dto.token !== undefined;
    const byCode = dto.identifier !== undefined && dto.code !== undefined;
    if (byLink === byCode) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Send either the reset link token, or your email/mobile with the 6-digit code.',
      );
    }

    const tokenRow = byLink
      ? await this.findLinkToken(dto.token as string)
      : await this.verifyCode(dto.identifier as string, dto.code as string);

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: tokenRow.userId },
      select: { email: true, phone: true },
    });
    this.passwords.assertStrong(dto.newPassword, [
      user.email ?? undefined,
      user.phone ?? undefined,
    ]);
    const passwordHash = await this.passwords.hash(dto.newPassword);

    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.authToken.updateMany({
        where: { id: tokenRow.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (consumed.count !== 1) throw this.invalidToken(byLink);
      await tx.user.update({
        where: { id: tokenRow.userId },
        data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
      });
      await this.sessions.revokeAllForUser(tokenRow.userId, undefined, tx);
    });
  }

  private async processResetRequest(identifier: string): Promise<void> {
    const lookup = this.users.parseIdentifier(identifier);
    if (!lookup) return;
    const user = await this.prisma.user.findUnique({
      where: 'email' in lookup ? { email: lookup.email } : { phone: lookup.phone },
      select: { id: true, role: true, accountStatus: true, email: true, phone: true },
    });
    if (!user || user.accountStatus !== AccountStatus.ACTIVE) return;

    const expiresAt = new Date(Date.now() + this.auth.passwordResetTtlMinutes * 60_000);
    if ('phone' in lookup && user.phone) {
      const code = generateNumericCode(6);
      await this.replaceLiveToken(user.id, this.codeHash(user.id, code), expiresAt);
      await this.sms.send({
        to: user.phone,
        body: `Your A/L Courses password reset code is ${code}. It expires in ${this.auth.passwordResetTtlMinutes} minutes. Do not share it.`,
        logSummary: 'password reset code',
      });
      return;
    }
    if (user.email) {
      const token = generateOpaqueToken(32);
      await this.replaceLiveToken(user.id, this.linkHash(token), expiresAt);
      const appUrl =
        user.role === UserRole.STUDENT ? this.apps.studentAppUrl : this.apps.tutorAppUrl;
      this.deliverResetLink(user.email, `${appUrl}/reset-password?token=${token}`);
    }
  }

  /**
   * No mail service in the pilot. Email delivery goes here later (e.g. an
   * SES/SMTP adapter); until then the link is logged in development only.
   */
  private deliverResetLink(email: string, link: string): void {
    if (this.isProduction) {
      this.logger.warn(
        { to: maskIdentifier(email) },
        'Password reset link created; email delivery is not configured',
      );
      return;
    }
    this.logger.log({ to: maskIdentifier(email), link }, '[DEV ONLY] Password reset link');
  }

  /** One live reset token per user (partial unique index auth_tokens_one_live). */
  private async replaceLiveToken(
    userId: bigint,
    tokenHash: HashBytes,
    expiresAt: Date,
  ): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.authToken.deleteMany({
        where: { userId, purpose: TokenPurpose.PASSWORD_RESET, consumedAt: null },
      }),
      this.prisma.authToken.create({
        data: { userId, purpose: TokenPurpose.PASSWORD_RESET, tokenHash, expiresAt },
      }),
    ]);
  }

  private async findLinkToken(token: string): Promise<{ id: bigint; userId: bigint }> {
    const row = await this.prisma.authToken.findUnique({
      where: { tokenHash: this.linkHash(token) },
      select: { id: true, userId: true, purpose: true, consumedAt: true, expiresAt: true },
    });
    if (
      !row ||
      row.purpose !== TokenPurpose.PASSWORD_RESET ||
      row.consumedAt !== null ||
      row.expiresAt <= new Date()
    ) {
      throw this.invalidToken(true);
    }
    return { id: row.id, userId: row.userId };
  }

  private async verifyCode(
    identifier: string,
    code: string,
  ): Promise<{ id: bigint; userId: bigint }> {
    const lookup: LoginLookup | null = this.users.parseIdentifier(identifier);
    const user = lookup
      ? await this.prisma.user.findUnique({
          where: 'email' in lookup ? { email: lookup.email } : { phone: lookup.phone },
          select: { id: true },
        })
      : null;
    const row = user
      ? await this.prisma.authToken.findFirst({
          where: { userId: user.id, purpose: TokenPurpose.PASSWORD_RESET, consumedAt: null },
          select: { id: true, userId: true, tokenHash: true, expiresAt: true, attemptCount: true },
        })
      : null;
    if (
      !row ||
      row.expiresAt <= new Date() ||
      row.attemptCount >= this.auth.passwordResetMaxCodeAttempts
    ) {
      throw this.invalidToken(false);
    }

    if (constantTimeEqual(this.codeHash(row.userId, code), row.tokenHash)) {
      return { id: row.id, userId: row.userId };
    }

    const attempts = row.attemptCount + 1;
    const exhausted = attempts >= this.auth.passwordResetMaxCodeAttempts;
    await this.prisma.authToken.update({
      where: { id: row.id },
      data: { attemptCount: attempts, ...(exhausted ? { consumedAt: new Date() } : {}) },
    });
    throw AppException.badRequest(
      ErrorCode.AUTH_RESET_CODE_INVALID,
      exhausted
        ? 'Too many wrong codes. Please request a new code.'
        : 'That code is not correct. Please check the SMS and try again.',
      { attemptsRemaining: this.auth.passwordResetMaxCodeAttempts - attempts },
    );
  }

  /** Bound to the user, so equal codes of two users never collide on the unique hash. */
  private codeHash(userId: bigint, code: string): HashBytes {
    return hmacSha256(this.auth.tokenHashSecret, `reset-code:${userId.toString()}:${code}`);
  }

  private linkHash(token: string): HashBytes {
    return hmacSha256(this.auth.tokenHashSecret, `reset-link:${token}`);
  }

  private invalidToken(byLink: boolean): AppException {
    return byLink
      ? AppException.badRequest(
          ErrorCode.AUTH_RESET_TOKEN_INVALID,
          'This reset link is invalid or has expired. Please request a new one.',
        )
      : AppException.badRequest(
          ErrorCode.AUTH_RESET_CODE_INVALID,
          'This code is invalid or has expired. Please request a new one.',
        );
  }
}
