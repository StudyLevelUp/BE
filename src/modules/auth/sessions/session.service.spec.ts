import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessTokenPayload } from '../../../common/authorization/auth-user';
import type { AppConfig } from '../../../config/app-config';
import type { AppConfigService } from '../../../config/config.module';
import { AccountStatus, UserRole } from '../../../generated/prisma/enums';
import type { PrismaService } from '../../../prisma/prisma.service';
import { classifyRefresh, type RefreshOutcome, SessionService } from './session.service';

const GRACE_SECONDS = 10;
const T0 = new Date('2026-12-08T08:00:00Z');
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

describe('classifyRefresh', () => {
  const live = { revokedAt: null, expiresAt: at(3600), replacedById: null };
  const rotated = { revokedAt: T0, expiresAt: at(3600), replacedById: 'next' };

  it('rotates an active token', () => {
    expect(classifyRefresh(live, true, at(1), GRACE_SECONDS)).toBe('active');
  });

  it('rejects an expired token, revoked or not', () => {
    expect(classifyRefresh(live, true, at(3600), GRACE_SECONDS)).toBe('expired');
    expect(classifyRefresh(rotated, true, at(4000), GRACE_SECONDS)).toBe('expired');
  });

  it('accepts a just-rotated token inside the grace window (parallel tabs)', () => {
    expect(classifyRefresh(rotated, true, at(GRACE_SECONDS), GRACE_SECONDS)).toBe('grace');
  });

  it('treats a rotated token after the grace window as reuse', () => {
    expect(classifyRefresh(rotated, true, at(GRACE_SECONDS + 1), GRACE_SECONDS)).toBe('reuse');
  });

  it('treats a token revoked by logout as reuse, even inside the window', () => {
    const loggedOut = { ...rotated, replacedById: null };
    expect(classifyRefresh(loggedOut, true, at(1), GRACE_SECONDS)).toBe('reuse');
  });

  it('gives no grace once the family has been revoked', () => {
    expect(classifyRefresh(rotated, false, at(1), GRACE_SECONDS)).toBe('reuse');
  });
});

interface SessionRow {
  id: string;
  userId: bigint;
  familyId: string;
  tokenHash: Uint8Array;
  isPersistent: boolean;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
}

type Where = {
  id?: string;
  userId?: bigint;
  familyId?: string | { not: string };
  revokedAt?: null;
  expiresAt?: { gt: Date };
};

const sameBytes = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

/** In-memory `user_sessions` with just the queries SessionService makes. */
class FakeDatabase {
  readonly rows: SessionRow[] = [];
  accountStatus: AccountStatus = AccountStatus.ACTIVE;

  private matches(row: SessionRow, where: Where): boolean {
    if (where.id !== undefined && row.id !== where.id) return false;
    if (where.userId !== undefined && row.userId !== where.userId) return false;
    if (typeof where.familyId === 'string' && row.familyId !== where.familyId) return false;
    if (typeof where.familyId === 'object' && row.familyId === where.familyId.not) return false;
    if (where.revokedAt === null && row.revokedAt !== null) return false;
    if (where.expiresAt && row.expiresAt.getTime() <= where.expiresAt.gt.getTime()) return false;
    return true;
  }

  readonly client = {
    $transaction: <T>(work: (tx: unknown) => Promise<T>): Promise<T> => work(this.client),
    $queryRaw: (_sql: TemplateStringsArray, tokenHash: Uint8Array) => {
      const row = this.rows.find((r) => sameBytes(r.tokenHash, tokenHash));
      return Promise.resolve(
        row
          ? [
              {
                session_id: row.id,
                user_id: row.userId,
                family_id: row.familyId,
                expires_at: row.expiresAt,
                revoked_at: row.revokedAt,
                replaced_by_id: row.replacedById,
                is_persistent: row.isPersistent,
              },
            ]
          : [],
      );
    },
    userSession: {
      create: ({ data }: { data: Omit<SessionRow, 'id' | 'revokedAt' | 'replacedById'> }) => {
        const row: SessionRow = { ...data, id: randomUUID(), revokedAt: null, replacedById: null };
        this.rows.push(row);
        return Promise.resolve({ id: row.id });
      },
      update: ({ where, data }: { where: { id: string }; data: Partial<SessionRow> }) => {
        const row = this.rows.find((r) => r.id === where.id);
        if (!row) throw new Error('row not found');
        Object.assign(row, data);
        return Promise.resolve(row);
      },
      updateMany: ({ where, data }: { where: Where; data: Partial<SessionRow> }) => {
        const hits = this.rows.filter((r) => this.matches(r, where));
        for (const row of hits) Object.assign(row, data);
        return Promise.resolve({ count: hits.length });
      },
      count: ({ where }: { where: Where }) =>
        Promise.resolve(this.rows.filter((r) => this.matches(r, where)).length),
    },
    user: {
      findUnique: ({ where }: { where: { id: bigint } }) =>
        Promise.resolve({
          id: where.id,
          role: UserRole.STUDENT,
          accountStatus: this.accountStatus,
          tutorProfiles: [],
        }),
    },
  };
}

const authConfig = {
  refreshSecret: 'refresh-secret-for-unit-tests-only-0123456789',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 86_400,
  refreshTtlRememberSeconds: 30 * 86_400,
  refreshReuseGraceSeconds: GRACE_SECONDS,
} as AppConfig['auth'];

const meta = { userAgent: 'vitest', ip: '127.0.0.1' };
const principal = { id: 42n, role: UserRole.STUDENT, tutorStatus: null };

function rotated(outcome: RefreshOutcome) {
  if (outcome.kind !== 'rotated') throw new Error(`expected rotation, got ${outcome.kind}`);
  return outcome.tokens;
}

describe('SessionService token rotation', () => {
  let db: FakeDatabase;
  let jwt: JwtService;
  let sessions: SessionService;

  beforeAll(() => Logger.overrideLogger(false));
  afterAll(() => Logger.overrideLogger(true));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    db = new FakeDatabase();
    jwt = new JwtService({ secret: 'access-secret-for-unit-tests-only-0123456789' });
    const config = { get: () => authConfig } as unknown as AppConfigService;
    sessions = new SessionService(db.client as unknown as PrismaService, jwt, config);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stores only a hash of the refresh token', async () => {
    const tokens = await sessions.startSession(principal, false, meta);
    expect(db.rows).toHaveLength(1);
    const stored = db.rows[0];
    expect(stored?.tokenHash).toEqual(sessions.hashRefreshToken(tokens.refreshToken));
    expect(Buffer.from(stored?.tokenHash ?? []).toString()).not.toContain(tokens.refreshToken);
  });

  it('rotates: new token in the same family, old token revoked and linked', async () => {
    const first = await sessions.startSession(principal, true, meta);
    vi.setSystemTime(at(60));
    const second = rotated(await sessions.rotate(first.refreshToken, meta));

    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.sessionId).toBe(first.sessionId);
    expect(second.persistent).toBe(true);
    const [oldRow, newRow] = db.rows;
    expect(oldRow?.revokedAt).toEqual(at(60));
    expect(oldRow?.replacedById).toBe(newRow?.id);
    expect(newRow?.revokedAt).toBeNull();

    const payload = jwt.decode<AccessTokenPayload>(second.accessToken);
    expect(payload).toMatchObject({ sub: '42', role: UserRole.STUDENT, sid: first.sessionId });
  });

  it('gives a parallel tab a sibling token inside the grace window', async () => {
    const first = await sessions.startSession(principal, false, meta);
    rotated(await sessions.rotate(first.refreshToken, meta));
    vi.setSystemTime(at(GRACE_SECONDS - 1));
    const sibling = rotated(await sessions.rotate(first.refreshToken, meta));

    expect(sibling.sessionId).toBe(first.sessionId);
    expect(db.rows.filter((r) => r.revokedAt === null)).toHaveLength(2);
  });

  it('detects reuse after the grace window and revokes the whole family', async () => {
    const first = await sessions.startSession(principal, false, meta);
    const second = rotated(await sessions.rotate(first.refreshToken, meta));
    const otherDevice = await sessions.startSession(principal, false, meta);

    vi.setSystemTime(at(GRACE_SECONDS + 5));
    const outcome = await sessions.rotate(first.refreshToken, meta);
    expect(outcome).toEqual({ kind: 'reused', userId: 42n, familyId: first.sessionId });

    const family = db.rows.filter((r) => r.familyId === first.sessionId);
    expect(family.every((r) => r.revokedAt !== null)).toBe(true);
    // The legitimate holder of the newest token is signed out too ...
    expect((await sessions.rotate(second.refreshToken, meta)).kind).toBe('reused');
    // ... but other devices keep their sessions.
    rotated(await sessions.rotate(otherDevice.refreshToken, meta));
    expect(await sessions.isFamilyActive(first.sessionId, 42n)).toBe(false);
  });

  it('rejects unknown and expired tokens', async () => {
    expect(await sessions.rotate('not-a-real-token', meta)).toEqual({ kind: 'invalid' });
    const tokens = await sessions.startSession(principal, false, meta);
    vi.setSystemTime(at(authConfig.refreshTtlSeconds));
    expect(await sessions.rotate(tokens.refreshToken, meta)).toEqual({ kind: 'invalid' });
  });

  it('ends the session of an account that is no longer active', async () => {
    const tokens = await sessions.startSession(principal, false, meta);
    db.accountStatus = AccountStatus.SUSPENDED;
    expect(await sessions.rotate(tokens.refreshToken, meta)).toEqual({ kind: 'invalid' });
    expect(db.rows.every((r) => r.revokedAt !== null)).toBe(true);
  });

  it('logout revokes only that device', async () => {
    const phone = await sessions.startSession(principal, false, meta);
    const laptop = await sessions.startSession(principal, false, meta);
    await sessions.revokeFamily(phone.sessionId, 42n);
    expect(await sessions.isFamilyActive(phone.sessionId, 42n)).toBe(false);
    expect(await sessions.isFamilyActive(laptop.sessionId, 42n)).toBe(true);
  });
});
