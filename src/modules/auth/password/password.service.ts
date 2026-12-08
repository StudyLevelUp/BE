import { Injectable, OnModuleInit } from '@nestjs/common';
import * as argon2 from 'argon2';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { generateOpaqueToken } from '../../../common/utils/crypto';
import { COMMON_PASSWORDS } from './common-passwords';

/** OWASP 2024+ baseline for argon2id: m=19 MiB, t=2, p=1. */
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export interface PasswordProblem {
  rule:
    | 'min_length'
    | 'max_length'
    | 'needs_letter'
    | 'needs_number'
    | 'too_common'
    | 'contains_personal_info';
  message: string;
}

/** Pure policy check (S-AUTH-06). `personal` = email, mobile or name to keep out of the password. */
export function checkPasswordStrength(
  password: string,
  personal: readonly (string | undefined)[] = [],
): PasswordProblem[] {
  const problems: PasswordProblem[] = [];
  if ([...password].length < PASSWORD_MIN_LENGTH) {
    problems.push({
      rule: 'min_length',
      message: `Use at least ${PASSWORD_MIN_LENGTH} characters.`,
    });
  }
  if ([...password].length > PASSWORD_MAX_LENGTH) {
    problems.push({
      rule: 'max_length',
      message: `Use at most ${PASSWORD_MAX_LENGTH} characters.`,
    });
  }
  if (!/\p{L}/u.test(password)) {
    problems.push({ rule: 'needs_letter', message: 'Include at least one letter.' });
  }
  if (!/\p{Nd}/u.test(password)) {
    problems.push({ rule: 'needs_number', message: 'Include at least one number.' });
  }
  const lowered = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lowered)) {
    problems.push({
      rule: 'too_common',
      message: 'This password is too common. Choose something harder to guess.',
    });
  }
  const personalParts = personal
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .map((value) => value.toLowerCase().split('@')[0]?.replace(/^\+94/, '0') ?? '')
    .filter((part) => part.length >= 4);
  if (personalParts.some((part) => lowered.includes(part))) {
    problems.push({
      rule: 'contains_personal_info',
      message: 'Do not use your name, email or mobile number in your password.',
    });
  }
  return problems;
}

@Injectable()
export class PasswordService implements OnModuleInit {
  /** Hash of a random secret, verified against when the account does not exist. */
  private dummyHash = '';

  async onModuleInit(): Promise<void> {
    this.dummyHash = await argon2.hash(generateOpaqueToken(), ARGON2_OPTIONS);
  }

  hash(password: string): Promise<string> {
    return argon2.hash(password, ARGON2_OPTIONS);
  }

  /**
   * Always runs one argon2 verification, even without a stored hash, so a
   * missing account takes as long as a wrong password.
   */
  async verify(storedHash: string | null | undefined, password: string): Promise<boolean> {
    if (!storedHash) {
      await argon2.verify(this.dummyHash, password).catch(() => false);
      return false;
    }
    try {
      return await argon2.verify(storedHash, password);
    } catch {
      return false;
    }
  }

  needsRehash(storedHash: string): boolean {
    return argon2.needsRehash(storedHash, ARGON2_OPTIONS);
  }

  /** Throws 400 AUTH_WEAK_PASSWORD listing every unmet rule. */
  assertStrong(password: string, personal: readonly (string | undefined)[] = []): void {
    const problems = checkPasswordStrength(password, personal);
    if (problems.length > 0) {
      throw AppException.badRequest(
        ErrorCode.AUTH_WEAK_PASSWORD,
        'Your password is too weak. Use at least 8 characters with a letter and a number.',
        { problems },
      );
    }
  }
}
