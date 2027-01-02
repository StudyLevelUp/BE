import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { maskEmail, normalizeEmail } from '../../../common/utils/contact';
import {
  constantTimeEqual,
  generateNumericCode,
  generateOpaqueToken,
  hmacSha256,
  type HashBytes,
} from '../../../common/utils/crypto';
import { UNICODE_NAME } from '../../../common/validation/validators';
import type { AppConfig } from '../../../config/app-config';
import type { AppConfigService } from '../../../config/config.module';
import { Prisma } from '../../../generated/prisma/client';
import { AccountStatus, UiLanguage, UserRole } from '../../../generated/prisma/enums';
import type { PrismaTx } from '../../../prisma/prisma.client';
import { PrismaService } from '../../../prisma/prisma.service';
import { signupCodeMail } from '../../mail/mail-templates';
import { MailService } from '../../mail/mail.service';
import type { GoogleSignInDto, StudentRegisterDto, VerifySignupDto } from '../dto/auth-request.dto';
import type { SignupStartedDto } from '../dto/auth-response.dto';
import { PasswordService } from '../password/password.service';
import { SessionService, type ClientMeta, type IssuedTokens } from '../sessions/session.service';
import { type GoogleIdentity, GoogleIdentityService } from './google-identity.service';

export const SIGNUP_CODE_TTL_MINUTES = 10;
export const SIGNUP_MAX_CODE_ATTEMPTS = 5;
export const SIGNUP_RESEND_SECONDS = 60;
/** A sign-up that was never finished is forgotten after this. */
export const SIGNUP_TTL_MS = 24 * 60 * 60 * 1000;
/** Emails to one address per hour, so nobody can flood another person's inbox. */
const MAX_MAILS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

/**
 * New students (S-AUTH-01). By email: a 6-digit code goes to the address and the
 * account is created when the code is right. Each sign-up has its own secret
 * token, so a stranger who signs up with the same address cannot slip their
 * password into the owner's account. With Google: the address is already proven.
 */
@Injectable()
export class StudentSignupService {
  private readonly logger = new Logger(StudentSignupService.name);
  private readonly auth: AppConfig['auth'];
  private readonly studentAppUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    private readonly google: GoogleIdentityService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.auth = config.get('auth', { infer: true });
    this.studentAppUrl = config.get('apps', { infer: true }).studentAppUrl;
  }

  async start(dto: StudentRegisterDto): Promise<SignupStartedDto> {
    const email = normalizeEmail(dto.email);
    this.passwords.assertStrong(dto.password, [email, dto.fullName]);
    await this.assertSchool(dto);
    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      throw this.duplicateAccount();
    }
    await this.assertMailAllowed(email);

    const token = generateOpaqueToken(32);
    const tokenHash = this.tokenHash(token);
    const code = generateNumericCode(6);
    const language = dto.preferredLanguage ?? UiLanguage.SI;
    const signup = await this.prisma.signup.create({
      data: {
        tokenHash,
        email,
        fullName: dto.fullName,
        passwordHash: await this.passwords.hash(dto.password),
        preferredLanguage: language,
        districtId: dto.districtId ?? null,
        schoolName: dto.schoolName ?? null,
        alYear: dto.alYear ?? null,
        codeHash: this.codeHash(tokenHash, code),
        codeExpiresAt: this.codeExpiry(),
      },
      select: { id: true },
    });
    try {
      await this.sendCode(email, code, language);
    } catch (error) {
      await this.prisma.signup.deleteMany({ where: { id: signup.id } });
      throw error;
    }
    return { signupToken: token, email, resendAfterSeconds: SIGNUP_RESEND_SECONDS };
  }

  async resend(token: string): Promise<SignupStartedDto> {
    const signup = await this.findSignup(token);
    const waitMs = signup.codeSentAt.getTime() + SIGNUP_RESEND_SECONDS * 1000 - Date.now();
    if (waitMs > 0) throw this.tooManyMails(Math.ceil(waitMs / 1000));
    await this.assertMailAllowed(signup.email);

    const code = generateNumericCode(6);
    // Matches the old send time, so two presses at once send one email.
    const claimed = await this.prisma.signup.updateMany({
      where: { id: signup.id, codeSentAt: signup.codeSentAt },
      data: {
        codeHash: this.codeHash(signup.tokenHash, code),
        codeExpiresAt: this.codeExpiry(),
        codeSentAt: new Date(),
        attemptCount: 0,
        sendCount: { increment: 1 },
      },
    });
    if (claimed.count !== 1) throw this.tooManyMails(SIGNUP_RESEND_SECONDS);
    await this.sendCode(signup.email, code, signup.preferredLanguage);
    return {
      signupToken: token,
      email: signup.email,
      resendAfterSeconds: SIGNUP_RESEND_SECONDS,
    };
  }

  /** The right code creates the account and signs the student in. */
  async verify(dto: VerifySignupDto, meta: ClientMeta): Promise<IssuedTokens> {
    const { id, tokenHash } = await this.findSignup(dto.signupToken);
    // Counted before the comparison, so parallel guesses cannot pass the limit.
    const counted = await this.prisma.signup.updateMany({
      where: {
        id,
        attemptCount: { lt: SIGNUP_MAX_CODE_ATTEMPTS },
        codeExpiresAt: { gt: new Date() },
      },
      data: { attemptCount: { increment: 1 } },
    });
    if (counted.count !== 1) {
      throw this.wrongCode('This code has expired. Please ask for a new one.', 0);
    }
    const signup = await this.prisma.signup.findUnique({ where: { id } });
    if (!signup) throw this.signupExpired();
    if (!constantTimeEqual(this.codeHash(tokenHash, dto.code), signup.codeHash)) {
      const left = Math.max(SIGNUP_MAX_CODE_ATTEMPTS - signup.attemptCount, 0);
      throw this.wrongCode(
        left > 0
          ? 'That code is not correct. Please check the email and try again.'
          : 'Too many wrong codes. Please ask for a new one.',
        left,
      );
    }

    return this.creating(() =>
      this.prisma.$transaction(async (tx) => {
        // The row goes with the code: a code works once.
        const used = await tx.signup.deleteMany({ where: { id } });
        if (used.count !== 1) throw this.signupExpired();
        await tx.signup.deleteMany({ where: { email: signup.email } });
        const school =
          signup.schoolName && signup.districtId !== null
            ? await tx.school.upsert({
                where: {
                  name_districtId: { name: signup.schoolName, districtId: signup.districtId },
                },
                create: { name: signup.schoolName, districtId: signup.districtId },
                update: {},
                select: { id: true },
              })
            : null;
        const userId = await this.createStudent(tx, {
          email: signup.email,
          fullName: signup.fullName,
          passwordHash: signup.passwordHash,
          preferredLanguage: signup.preferredLanguage,
          districtId: signup.districtId,
          alYear: signup.alYear,
          schoolId: school?.id ?? null,
        });
        return this.startSession(userId, dto.rememberMe ?? false, meta, tx);
      }),
    );
  }

  /** Signs in with Google; the first time, this creates the account. */
  async signInWithGoogle(dto: GoogleSignInDto, meta: ClientMeta): Promise<IssuedTokens> {
    const identity = await this.google.verify(dto.credential);
    const rememberMe = dto.rememberMe ?? false;
    const select = {
      id: true,
      role: true,
      accountStatus: true,
      googleSub: true,
      emailVerifiedAt: true,
    } satisfies Prisma.UserSelect;
    const known =
      (await this.prisma.user.findUnique({ where: { googleSub: identity.sub }, select })) ??
      (await this.prisma.user.findUnique({ where: { email: identity.email }, select }));

    if (!known) {
      return this.creating(() =>
        this.prisma.$transaction(async (tx) => {
          await tx.signup.deleteMany({ where: { email: identity.email } });
          const userId = await this.createStudent(tx, {
            email: identity.email,
            fullName: displayName(identity),
            googleSub: identity.sub,
            preferredLanguage: dto.preferredLanguage ?? UiLanguage.SI,
          });
          return this.startSession(userId, rememberMe, meta, tx);
        }),
      );
    }

    if (known.role !== UserRole.STUDENT) {
      throw AppException.forbidden(
        ErrorCode.AUTH_GOOGLE_NOT_STUDENT,
        'This email belongs to a teacher or team account. Please use another Google account.',
      );
    }
    if (known.accountStatus !== AccountStatus.ACTIVE) {
      throw AppException.forbidden(
        ErrorCode.AUTH_ACCOUNT_SUSPENDED,
        'This account has been suspended. Please contact the team.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const linking = known.googleSub !== identity.sub;
      // Nobody ever proved the address of this account, so its password may be a
      // stranger's. Google proves it now: the old password and sessions end.
      const unproven = linking && known.emailVerifiedAt === null;
      if (unproven) await this.sessions.revokeAllForUser(known.id, undefined, tx);
      await tx.user.update({
        where: { id: known.id },
        data: {
          lastLoginAt: new Date(),
          ...(linking ? { googleSub: identity.sub } : {}),
          ...(unproven ? { emailVerifiedAt: new Date(), passwordHash: null } : {}),
        },
      });
      return this.startSession(known.id, rememberMe, meta, tx);
    });
  }

  private async createStudent(
    tx: PrismaTx,
    student: {
      email: string;
      fullName: string;
      passwordHash?: string;
      googleSub?: string;
      preferredLanguage: UiLanguage;
      schoolId?: number | null;
      districtId?: number | null;
      alYear?: number | null;
    },
  ): Promise<bigint> {
    const now = new Date();
    const user = await tx.user.create({
      data: {
        role: UserRole.STUDENT,
        email: student.email,
        passwordHash: student.passwordHash ?? null,
        googleSub: student.googleSub ?? null,
        preferredLanguage: student.preferredLanguage,
        emailVerifiedAt: now,
        lastLoginAt: now,
      },
      select: { id: true },
    });
    await tx.studentProfile.create({
      data: {
        id: user.id,
        fullName: student.fullName,
        schoolId: student.schoolId ?? null,
        districtId: student.districtId ?? null,
        alYear: student.alYear ?? null,
      },
    });
    return user.id;
  }

  private startSession(
    id: bigint,
    rememberMe: boolean,
    meta: ClientMeta,
    tx: PrismaTx,
  ): Promise<IssuedTokens> {
    return this.sessions.startSession(
      { id, role: UserRole.STUDENT, tutorStatus: null },
      rememberMe,
      meta,
      tx,
    );
  }

  /** Lost a race with a parallel sign-up of the same email. */
  private async creating(create: () => Promise<IssuedTokens>): Promise<IssuedTokens> {
    try {
      return await create();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw this.duplicateAccount();
      }
      throw error;
    }
  }

  private async findSignup(token: string) {
    const signup = await this.prisma.signup.findUnique({
      where: { tokenHash: this.tokenHash(token) },
    });
    if (!signup || signup.createdAt.getTime() < Date.now() - SIGNUP_TTL_MS) {
      throw this.signupExpired();
    }
    return signup;
  }

  private async assertSchool(dto: StudentRegisterDto): Promise<void> {
    if (dto.districtId === undefined) {
      if (!dto.schoolName) return;
      throw this.invalidDistrict('Choose the district of your school.');
    }
    const district = await this.prisma.district.findUnique({
      where: { id: dto.districtId },
      select: { id: true },
    });
    if (!district) throw this.invalidDistrict('Unknown district.');
  }

  private async assertMailAllowed(email: string): Promise<void> {
    const sent = await this.prisma.signup.aggregate({
      where: { email, codeSentAt: { gt: new Date(Date.now() - HOUR_MS) } },
      _sum: { sendCount: true },
    });
    if ((sent._sum.sendCount ?? 0) >= MAX_MAILS_PER_HOUR) throw this.tooManyMails(HOUR_MS / 1000);
  }

  private async sendCode(email: string, code: string, language: UiLanguage): Promise<void> {
    try {
      await this.mail.send(
        signupCodeMail(email, code, SIGNUP_CODE_TTL_MINUTES, language, this.studentAppUrl),
      );
    } catch (error) {
      this.logger.error({ err: error, to: maskEmail(email) }, 'Sign-up code was not sent');
      throw new AppException(
        HttpStatus.SERVICE_UNAVAILABLE,
        ErrorCode.EMAIL_NOT_SENT,
        'We could not send the email. Please try again shortly.',
      );
    }
  }

  private codeExpiry(): Date {
    return new Date(Date.now() + SIGNUP_CODE_TTL_MINUTES * 60_000);
  }

  private tokenHash(token: string): HashBytes {
    return hmacSha256(this.auth.tokenHashSecret, `signup:${token}`);
  }

  /** Bound to the sign-up, so a code only works where it was asked for. */
  private codeHash(tokenHash: Uint8Array, code: string): HashBytes {
    const signup = Buffer.from(tokenHash).toString('base64url');
    return hmacSha256(this.auth.tokenHashSecret, `signup-code:${signup}:${code}`);
  }

  private invalidDistrict(message: string): AppException {
    return AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      'Please choose a district from the list.',
      [{ field: 'districtId', messages: [message] }],
    );
  }

  private wrongCode(message: string, attemptsRemaining: number): AppException {
    return AppException.badRequest(ErrorCode.AUTH_VERIFICATION_CODE_INVALID, message, {
      attemptsRemaining,
    });
  }

  private signupExpired(): AppException {
    return AppException.badRequest(
      ErrorCode.AUTH_SIGNUP_EXPIRED,
      'This sign-up has expired. Please start again.',
    );
  }

  private tooManyMails(retryAfterSeconds: number): AppException {
    return AppException.tooManyRequests(
      ErrorCode.RATE_LIMITED,
      'We already sent a code. Please wait before asking for another one.',
      { retryAfterSeconds },
    );
  }

  private duplicateAccount(): AppException {
    return AppException.conflict(
      ErrorCode.ACCOUNT_ALREADY_EXISTS,
      'An account with this email already exists. Try logging in or resetting your password.',
    );
  }
}

/** Google allows any text as a name; profiles allow letters, so fall back to a neutral one. */
export function displayName({ name, email }: Pick<GoogleIdentity, 'name' | 'email'>): string {
  const fromEmail = (email.split('@')[0] ?? '').replace(/[^\p{L}]+/gu, ' ');
  for (const candidate of [name ?? '', fromEmail]) {
    const clean = candidate.trim().replace(/\s+/g, ' ').slice(0, 120).trim();
    if (clean.length >= 2 && UNICODE_NAME.test(clean)) return clean;
  }
  return 'Student';
}
