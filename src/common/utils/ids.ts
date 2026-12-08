import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

const MAX_BIGINT = 9_223_372_036_854_775_807n;
const DECIMAL_ID = /^[1-9][0-9]{0,18}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Parses a positive BIGINT id sent as a decimal string; 400 otherwise. */
export function parseBigIntId(raw: string, field = 'id'): bigint {
  if (DECIMAL_ID.test(raw)) {
    const value = BigInt(raw);
    if (value <= MAX_BIGINT) return value;
  }
  throw AppException.badRequest(ErrorCode.INVALID_ID, `The ${field} is not valid.`, { field });
}

/** Parses a positive INTEGER/SMALLINT id (subjects, districts, syllabus); 400 otherwise. */
export function parseIntId(raw: string, field = 'id', max = 2_147_483_647): number {
  if (/^[1-9][0-9]{0,9}$/.test(raw)) {
    const value = Number(raw);
    if (value <= max) return value;
  }
  throw AppException.badRequest(ErrorCode.INVALID_ID, `The ${field} is not valid.`, { field });
}

export function isBigIntId(raw: string): boolean {
  return DECIMAL_ID.test(raw) && BigInt(raw) <= MAX_BIGINT;
}

/** Validates a UUID string; 400 otherwise. */
export function parseUuid(raw: string, field = 'id'): string {
  if (UUID.test(raw)) return raw.toLowerCase();
  throw AppException.badRequest(ErrorCode.INVALID_ID, `The ${field} is not valid.`, { field });
}
