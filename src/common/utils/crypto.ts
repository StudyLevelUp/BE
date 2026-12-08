import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** 256-bit opaque token, URL-safe. */
export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Uniform 6-digit code (000000-999999). */
export function generateNumericCode(digits = 6): string {
  return randomInt(0, 10 ** digits)
    .toString()
    .padStart(digits, '0');
}

/** Bytes as Prisma 7 models BYTEA columns. */
export type HashBytes = Uint8Array<ArrayBuffer>;

/** HMAC-SHA-256 -> 32 bytes (stored in BYTEA `token_hash` columns). */
export function hmacSha256(secret: string, value: string): HashBytes {
  return Uint8Array.from(createHmac('sha256', secret).update(value, 'utf8').digest());
}

/** Constant-time comparison of two byte strings of possibly different length. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    // Still spend the same time, then fail.
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/** Random signed 31-bit integer for per-attempt shuffle seeds. */
export function randomSeed(): number {
  return randomInt(0, 2 ** 31 - 1);
}
