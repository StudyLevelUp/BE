import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../../common/authorization/auth-user';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { normalizeEmail, normalizeSriLankanMobile } from '../../common/utils/contact';
import type { AppConfig } from '../../config/app-config';
import type { AppConfigService } from '../../config/config.module';
import { Prisma } from '../../generated/prisma/client';
import {
  AccountStatus,
  AlStream,
  MediumType,
  OrderStatus,
  UiLanguage,
  UserRole,
} from '../../generated/prisma/enums';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { StorageService } from '../media/storage/storage.service';
import { RatingStatsService } from '../reviews/rating-stats.service';
import type { LoginLookup } from '../users/users.service';
import type {
  ChangePasswordDto,
  DeleteAccountDto,
  StudentRegisterDto,
} from './dto/auth-request.dto';
import { PasswordService } from './password/password.service';
import { SessionService, type ClientMeta, type IssuedTokens } from './sessions/session.service';

/** Orders without money behind them: nothing to keep when the account goes. */
const NEVER_PAID = {
  status: { notIn: [OrderStatus.PAID, OrderStatus.REFUNDED] },
  payments: { none: {} },
} satisfies Prisma.OrderWhereInput;

const INVALID_CREDENTIALS = 'Email/mobile or password is incorrect.';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly auth: AppConfig['auth'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly storage: StorageService,
    private readonly ratingStats: RatingStatsService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.auth = config.get('auth', { infer: true });
  }

  /** S-AUTH-01 / S-AUTH-06: creates the student and signs them in. */
  async registerStudent(dto: StudentRegisterDto, meta: ClientMeta): Promise<IssuedTokens> {
    const email = dto.email ? normalizeEmail(dto.email) : undefined;
    const phone = dto.mobile ? normalizeSriLankanMobile(dto.mobile) : undefined;
    this.assertRegistrationShape(dto, phone);
    this.passwords.assertStrong(dto.password, [email, phone ?? undefined, dto.fullName]);

    const existing = await this.prisma.user.findFirst({
      where: { OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] },
      select: { id: true },
    });
    if (existing) throw this.duplicateAccount();

    if (dto.districtId !== undefined) {
      const district = await this.prisma.district.findUnique({
        where: { id: dto.districtId },
        select: { id: true },
      });
      if (!district) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          'Please choose a district from the list.',
          [{ field: 'districtId', messages: ['Unknown district.'] }],
        );
      }
    }

    const passwordHash = await this.passwords.hash(dto.password);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const school =
          dto.schoolName && dto.districtId !== undefined
            ? await tx.school.upsert({
                where: { name_districtId: { name: dto.schoolName, districtId: dto.districtId } },
                create: { name: dto.schoolName, districtId: dto.districtId },
                update: {},
                select: { id: true },
              })
            : null;
        const user = await tx.user.create({
          data: {
            role: UserRole.STUDENT,
            email: email ?? null,
            phone: phone ?? null,
            passwordHash,
            preferredLanguage: dto.preferredLanguage ?? UiLanguage.SI,
            lastLoginAt: new Date(),
          },
          select: { id: true },
        });
        await tx.studentProfile.create({
          data: {
            id: user.id,
            fullName: dto.fullName,
            schoolId: school?.id ?? null,
            districtId: dto.districtId ?? null,
            alYear: dto.alYear ?? null,
          },
        });
        return this.sessions.startSession(
          { id: user.id, role: UserRole.STUDENT, tutorStatus: null },
          dto.rememberMe ?? false,
          meta,
          tx,
        );
      });
    } catch (error) {
      // Lost a race with a parallel registration of the same email/mobile.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw this.duplicateAccount();
      }
      throw error;
    }
  }

  /**
   * S-AUTH-02, T-AUTH-02 and back-office login. Unknown account, wrong role,
   * invited account and wrong password all produce the same message and run
   * one argon2 verification, so they are indistinguishable.
   */
  async login(
    role: UserRole,
    lookup: LoginLookup | null,
    password: string,
    rememberMe: boolean,
    meta: ClientMeta,
  ): Promise<IssuedTokens> {
    const user = lookup
      ? await this.prisma.user.findUnique({
          where: 'email' in lookup ? { email: lookup.email } : { phone: lookup.phone },
          select: {
            id: true,
            role: true,
            passwordHash: true,
            accountStatus: true,
            lockedUntil: true,
            tutorProfiles: { select: { approvalStatus: true }, take: 1 },
          },
        })
      : null;
    const candidate = user && user.role === role ? user : null;

    if (candidate?.lockedUntil && candidate.lockedUntil > new Date()) {
      const retryAfterSeconds = Math.ceil((candidate.lockedUntil.getTime() - Date.now()) / 1000);
      throw AppException.tooManyRequests(
        ErrorCode.AUTH_ACCOUNT_LOCKED,
        `Too many failed attempts. Please try again in ${Math.ceil(retryAfterSeconds / 60)} minutes or reset your password.`,
        { retryAfterSeconds },
      );
    }

    const passwordOk = await this.passwords.verify(candidate?.passwordHash, password);
    if (!candidate || !passwordOk) {
      if (candidate) await this.recordFailedLogin(candidate.id);
      throw AppException.unauthorized(ErrorCode.AUTH_INVALID_CREDENTIALS, INVALID_CREDENTIALS);
    }
    if (candidate.accountStatus === AccountStatus.SUSPENDED) {
      throw AppException.forbidden(
        ErrorCode.AUTH_ACCOUNT_SUSPENDED,
        'This account has been suspended. Please contact the team.',
      );
    }
    if (candidate.accountStatus !== AccountStatus.ACTIVE) {
      throw AppException.unauthorized(ErrorCode.AUTH_INVALID_CREDENTIALS, INVALID_CREDENTIALS);
    }

    const rehash =
      candidate.passwordHash && this.passwords.needsRehash(candidate.passwordHash)
        ? await this.passwords.hash(password)
        : undefined;
    await this.prisma.user.update({
      where: { id: candidate.id },
      data: {
        failedLoginCount: 0,
        lockedUntil: null,
        lastLoginAt: new Date(),
        ...(rehash ? { passwordHash: rehash } : {}),
      },
    });

    return this.sessions.startSession(
      {
        id: candidate.id,
        role: candidate.role,
        tutorStatus: candidate.tutorProfiles[0]?.approvalStatus ?? null,
      },
      rememberMe,
      meta,
    );
  }

  /** POST /auth/refresh: rotation with reuse detection. */
  async refresh(
    rawRefreshToken: string,
    meta: ClientMeta,
    expectedRole: UserRole | null = null,
  ): Promise<IssuedTokens> {
    const outcome = await this.sessions.rotate(rawRefreshToken, meta, expectedRole);
    switch (outcome.kind) {
      case 'rotated':
        return outcome.tokens;
      case 'reused':
        this.logger.warn(
          { userId: outcome.userId.toString(), sid: outcome.familyId },
          'Refresh token reuse detected; session family revoked',
        );
        throw AppException.unauthorized(
          ErrorCode.AUTH_REFRESH_TOKEN_REUSED,
          'For your security you have been logged out. Please log in again.',
        );
      case 'invalid':
        throw AppException.unauthorized(
          ErrorCode.AUTH_REFRESH_TOKEN_INVALID,
          'Your session has expired. Please log in again.',
        );
    }
  }

  /** S-AUTH-03 / T-AUTH-03: ends the current device session only. Idempotent. */
  async logout(rawRefreshToken: string | undefined, user: AuthUser | undefined): Promise<void> {
    if (rawRefreshToken) {
      const family = await this.sessions.findFamilyId(rawRefreshToken);
      if (family) await this.sessions.revokeFamily(family.familyId, family.userId);
      return;
    }
    if (user) await this.sessions.revokeFamily(user.sessionId, user.id);
  }

  async logoutAll(user: AuthUser): Promise<void> {
    await this.sessions.revokeAllForUser(user.id);
  }

  /** S-AUTH-07 / T-AUTH-05: keeps this device signed in, signs out all others. */
  async changePassword(user: AuthUser, dto: ChangePasswordDto): Promise<void> {
    const account = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { passwordHash: true, email: true, phone: true },
    });
    if (!(await this.passwords.verify(account.passwordHash, dto.currentPassword))) {
      throw AppException.badRequest(
        ErrorCode.AUTH_CURRENT_PASSWORD_INCORRECT,
        'Your current password is not correct.',
      );
    }
    if (dto.newPassword === dto.currentPassword) {
      throw AppException.badRequest(
        ErrorCode.AUTH_PASSWORD_REUSED,
        'Choose a new password that is different from the current one.',
      );
    }
    this.passwords.assertStrong(dto.newPassword, [
      account.email ?? undefined,
      account.phone ?? undefined,
    ]);
    const passwordHash = await this.passwords.hash(dto.newPassword);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
      await this.sessions.revokeAllForUser(user.id, user.sessionId, tx);
    });
  }

  /**
   * S-AUTH-08 (students): removes the account. Deleting the user cascades to
   * the profile, enrolments, progress, attempts, notes, reviews, sessions and
   * tokens; reports and feedback stay anonymously (FK SET NULL). Uploaded
   * files (the profile photo) are removed from storage after the commit.
   *
   * Orders that were paid are kept for the accounts and the tutor's earnings.
   * They need their student row, so that row stays with nothing personal in it
   * (see anonymizeStudent).
   */
  async deleteStudentAccount(user: AuthUser, dto: DeleteAccountDto): Promise<void> {
    const account = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { role: true, passwordHash: true },
    });
    if (account.role !== UserRole.STUDENT) {
      throw AppException.forbidden(
        ErrorCode.ACCOUNT_DELETE_NOT_ALLOWED,
        'Please contact the team to close this account.',
      );
    }
    if (!(await this.passwords.verify(account.passwordHash, dto.password))) {
      throw AppException.badRequest(
        ErrorCode.AUTH_CURRENT_PASSWORD_INCORRECT,
        'Your password is not correct.',
      );
    }

    const storageKeys = await this.prisma.$transaction(async (tx) => {
      const files = await tx.mediaFile.findMany({
        where: { uploadedById: user.id },
        select: { id: true, storageKey: true },
      });
      // Locks the orders, so a payment cannot be recorded half-way through.
      await tx.$queryRaw`SELECT order_id FROM orders WHERE student_id = ${user.id} FOR UPDATE`;
      const reviewed = await tx.enrolment.findMany({
        where: { studentId: user.id, review: { isNot: null } },
        orderBy: { courseId: 'asc' },
        select: { courseId: true },
      });
      await tx.enrolment.deleteMany({ where: { studentId: user.id } });
      await tx.order.deleteMany({ where: { studentId: user.id, ...NEVER_PAID } });
      if (await tx.order.count({ where: { studentId: user.id } })) {
        await this.anonymizeStudent(tx, user.id);
      } else {
        await tx.user.delete({ where: { id: user.id } });
      }
      for (const { courseId } of reviewed) await this.ratingStats.recompute(courseId, tx);
      await tx.mediaFile.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
      return files.map((f) => f.storageKey);
    });
    await this.storage.deleteObjects(storageKeys).catch((error: unknown) => {
      this.logger.error(
        { err: error, count: storageKeys.length },
        'Could not delete storage objects of a deleted account',
      );
    });
  }

  /**
   * Empties a student whose paid orders are kept: no name, contact, study
   * details, photo, sessions or history, and no way to sign in. The address
   * satisfies users_has_login_id and frees the real one for a new account.
   */
  private async anonymizeStudent(tx: PrismaTx, userId: bigint): Promise<void> {
    await tx.userSession.deleteMany({ where: { userId } });
    await tx.authToken.deleteMany({ where: { userId } });
    await tx.notification.deleteMany({ where: { userId } });
    await tx.studyActivityDay.deleteMany({ where: { studentId: userId } });
    await tx.problemReport.updateMany({
      where: { reporterId: userId },
      data: { reporterId: null },
    });
    await tx.platformFeedback.updateMany({ where: { userId }, data: { userId: null } });
    await tx.studentProfile.updateMany({
      where: { id: userId },
      data: {
        fullName: 'Deleted account',
        schoolId: null,
        districtId: null,
        alYear: null,
        medium: MediumType.SINHALA,
        stream: AlStream.PHYSICAL_SCIENCE,
        photoFileId: null,
      },
    });
    await tx.user.update({
      where: { id: userId },
      data: {
        email: `deleted-${userId}@deleted.invalid`,
        phone: null,
        // The database wants a password here: a random one nobody knows.
        passwordHash: await this.passwords.hash(randomBytes(32).toString('base64url')),
        accountStatus: AccountStatus.SUSPENDED,
        emailVerifiedAt: null,
        phoneVerifiedAt: null,
        lastLoginAt: null,
      },
    });
  }

  private assertRegistrationShape(dto: StudentRegisterDto, phone: string | null | undefined): void {
    const errors: { field: string; messages: string[] }[] = [];
    if (!dto.email && !dto.mobile) {
      errors.push({ field: 'email', messages: ['Enter an email address or a mobile number.'] });
    }
    if (dto.mobile && !phone) {
      errors.push({
        field: 'mobile',
        messages: ['Enter a Sri Lankan mobile number such as 071 234 5678.'],
      });
    }
    if (dto.schoolName && dto.districtId === undefined) {
      errors.push({ field: 'districtId', messages: ['Choose the district of your school.'] });
    }
    if (errors.length > 0) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Some details are missing or not valid. Please check the highlighted fields.',
        errors,
      );
    }
  }

  private duplicateAccount(): AppException {
    return AppException.conflict(
      ErrorCode.ACCOUNT_ALREADY_EXISTS,
      'An account with this email or mobile number already exists. Try logging in or resetting your password.',
    );
  }

  private async recordFailedLogin(userId: bigint): Promise<void> {
    const { failedLoginCount } = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    if (failedLoginCount >= this.auth.loginMaxFailedAttempts) {
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          failedLoginCount: 0,
          lockedUntil: new Date(Date.now() + this.auth.loginLockoutMinutes * 60_000),
        },
      });
      this.logger.warn(
        { userId: userId.toString() },
        'Account temporarily locked after failed logins',
      );
    }
  }
}
