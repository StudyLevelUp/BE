import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { AccessTokenPayload } from '../../../common/authorization/auth-user';
import { generateOpaqueToken, hmacSha256, type HashBytes } from '../../../common/utils/crypto';
import type { AppConfig } from '../../../config/app-config';
import type { AppConfigService } from '../../../config/config.module';
import {
  AccountStatus,
  type TutorApprovalStatus,
  type UserRole,
} from '../../../generated/prisma/enums';
import type { PrismaTx } from '../../../prisma/prisma.client';
import { PrismaService } from '../../../prisma/prisma.service';

export interface ClientMeta {
  userAgent: string | null;
  ip: string | null;
}

export interface SessionPrincipal {
  id: bigint;
  role: UserRole;
  tutorStatus: TutorApprovalStatus | null;
}

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
  persistent: boolean;
  /** Refresh-token family id; the `sid` claim. */
  sessionId: string;
  userId: bigint;
  /** Role of the signed-in user: picks the app's refresh cookie. */
  role: UserRole;
}

export type RefreshOutcome =
  | { kind: 'rotated'; tokens: IssuedTokens }
  | { kind: 'invalid' }
  | { kind: 'reused'; userId: bigint; familyId: string };

/** What a presented refresh token means, given its row. */
export type RefreshClassification = 'active' | 'expired' | 'grace' | 'reuse';

/**
 * Pure rotation rule (unit-tested):
 * - expired             -> reject
 * - not revoked         -> rotate
 * - revoked by rotation within the grace window while the family is still
 *   alive -> concurrent tab, issue a sibling token
 * - anything else revoked -> reuse (theft): revoke the whole family
 */
export function classifyRefresh(
  row: { revokedAt: Date | null; expiresAt: Date; replacedById: string | null },
  familyHasActiveToken: boolean,
  now: Date,
  graceSeconds: number,
): RefreshClassification {
  if (row.expiresAt.getTime() <= now.getTime()) return 'expired';
  if (row.revokedAt === null) return 'active';
  const withinGrace = now.getTime() - row.revokedAt.getTime() <= graceSeconds * 1000;
  if (row.replacedById !== null && withinGrace && familyHasActiveToken) return 'grace';
  return 'reuse';
}

interface LockedSessionRow {
  session_id: string;
  user_id: bigint;
  family_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  replaced_by_id: string | null;
  is_persistent: boolean;
}

/**
 * Access tokens (JWT, 15 min) and rotating opaque refresh tokens stored as
 * HMAC-SHA-256 hashes in `user_sessions`, one row per issued token.
 */
@Injectable()
export class SessionService {
  private readonly logger = new Logger(SessionService.name);
  private readonly auth: AppConfig['auth'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.auth = config.get('auth', { infer: true });
  }

  /** Starts a new device session (login, registration, invite acceptance). */
  async startSession(
    principal: SessionPrincipal,
    persistent: boolean,
    meta: ClientMeta,
    db: PrismaTx = this.prisma,
  ): Promise<IssuedTokens> {
    const familyId = randomUUID();
    const { refreshToken, expiresAt } = await this.insertRefreshToken(
      db,
      principal.id,
      familyId,
      persistent,
      meta,
    );
    return this.buildTokens(principal, familyId, refreshToken, expiresAt, persistent);
  }

  /**
   * POST /auth/refresh. The presented token's row is locked FOR UPDATE, so
   * two parallel refreshes are serialised; the second one sees the first's
   * rotation and is handled by the grace rule.
   */
  async rotate(
    rawRefreshToken: string,
    meta: ClientMeta,
    expectedRole: UserRole | null = null,
  ): Promise<RefreshOutcome> {
    const tokenHash = this.hashRefreshToken(rawRefreshToken);
    const now = new Date();

    return this.prisma.$transaction(async (tx): Promise<RefreshOutcome> => {
      const [row] = await tx.$queryRaw<LockedSessionRow[]>`
        SELECT session_id, user_id, family_id, expires_at, revoked_at, replaced_by_id, is_persistent
        FROM user_sessions
        WHERE token_hash = ${tokenHash}
        FOR UPDATE`;
      if (!row) return { kind: 'invalid' };

      const familyHasActiveToken =
        row.revoked_at === null ||
        (await tx.userSession.count({
          where: { familyId: row.family_id, revokedAt: null, expiresAt: { gt: now } },
        })) > 0;

      const classification = classifyRefresh(
        { revokedAt: row.revoked_at, expiresAt: row.expires_at, replacedById: row.replaced_by_id },
        familyHasActiveToken,
        now,
        this.auth.refreshReuseGraceSeconds,
      );

      if (classification === 'expired') return { kind: 'invalid' };
      if (classification === 'reuse') {
        // Committed together with the outcome: the caller throws afterwards.
        await tx.userSession.updateMany({
          where: { familyId: row.family_id, revokedAt: null },
          data: { revokedAt: now },
        });
        return { kind: 'reused', userId: row.user_id, familyId: row.family_id };
      }

      const principal = await this.loadActivePrincipal(tx, row.user_id);
      // A token presented to another app (e.g. a tutor's session on the
      // Student App) is refused without touching the session.
      if (principal && expectedRole && principal.role !== expectedRole) {
        return { kind: 'invalid' };
      }
      if (!principal) {
        await tx.userSession.updateMany({
          where: { familyId: row.family_id, revokedAt: null },
          data: { revokedAt: now },
        });
        return { kind: 'invalid' };
      }

      const { refreshToken, expiresAt, sessionRowId } = await this.insertRefreshToken(
        tx,
        row.user_id,
        row.family_id,
        row.is_persistent,
        meta,
      );
      if (classification === 'active') {
        await tx.userSession.update({
          where: { id: row.session_id },
          data: { revokedAt: now, replacedById: sessionRowId, lastSeenAt: now },
        });
      }
      const tokens = await this.buildTokens(
        principal,
        row.family_id,
        refreshToken,
        expiresAt,
        row.is_persistent,
      );
      return { kind: 'rotated', tokens };
    });
  }

  /** Family id of a refresh token in any state (logout), or null. */
  async findFamilyId(
    rawRefreshToken: string,
  ): Promise<{ familyId: string; userId: bigint } | null> {
    const session = await this.prisma.userSession.findUnique({
      where: { tokenHash: this.hashRefreshToken(rawRefreshToken) },
      select: { familyId: true, userId: true },
    });
    return session;
  }

  /** Logout of one device: revokes every token of the family. */
  async revokeFamily(familyId: string, userId: bigint, db: PrismaTx = this.prisma): Promise<void> {
    await db.userSession.updateMany({
      where: { familyId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Logout everywhere, optionally keeping the current device. */
  async revokeAllForUser(
    userId: bigint,
    exceptFamilyId?: string,
    db: PrismaTx = this.prisma,
  ): Promise<number> {
    const result = await db.userSession.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptFamilyId ? { familyId: { not: exceptFamilyId } } : {}),
      },
      data: { revokedAt: new Date() },
    });
    return result.count;
  }

  /** Used by JwtStrategy: the device session behind an access token is still live. */
  async isFamilyActive(familyId: string, userId: bigint): Promise<boolean> {
    const count = await this.prisma.userSession.count({
      where: { familyId, userId, revokedAt: null, expiresAt: { gt: new Date() } },
    });
    return count > 0;
  }

  hashRefreshToken(raw: string): HashBytes {
    return hmacSha256(this.auth.refreshSecret, raw);
  }

  private async loadActivePrincipal(
    db: PrismaTx,
    userId: bigint,
  ): Promise<SessionPrincipal | null> {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        accountStatus: true,
        tutorProfiles: { select: { approvalStatus: true }, take: 1 },
      },
    });
    if (!user || user.accountStatus !== AccountStatus.ACTIVE) return null;
    return {
      id: user.id,
      role: user.role,
      tutorStatus: user.tutorProfiles[0]?.approvalStatus ?? null,
    };
  }

  private async insertRefreshToken(
    db: PrismaTx,
    userId: bigint,
    familyId: string,
    persistent: boolean,
    meta: ClientMeta,
  ): Promise<{ refreshToken: string; expiresAt: Date; sessionRowId: string }> {
    const refreshToken = generateOpaqueToken(32);
    const ttlSeconds = persistent
      ? this.auth.refreshTtlRememberSeconds
      : this.auth.refreshTtlSeconds;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const created = await db.userSession.create({
      data: {
        userId,
        familyId,
        tokenHash: this.hashRefreshToken(refreshToken),
        isPersistent: persistent,
        expiresAt,
        userAgent: meta.userAgent?.slice(0, 512) ?? null,
        ipAddress: meta.ip && isIP(meta.ip) ? meta.ip : null,
      },
      select: { id: true },
    });
    return { refreshToken, expiresAt, sessionRowId: created.id };
  }

  private async buildTokens(
    principal: SessionPrincipal,
    familyId: string,
    refreshToken: string,
    refreshTokenExpiresAt: Date,
    persistent: boolean,
  ): Promise<IssuedTokens> {
    const payload: AccessTokenPayload = {
      sub: principal.id.toString(),
      role: principal.role,
      sid: familyId,
      ...(principal.tutorStatus ? { tutorStatus: principal.tutorStatus } : {}),
    };
    const accessToken = await this.jwt.signAsync(payload, {
      expiresIn: this.auth.accessTtlSeconds,
    });
    this.logger.debug({ userId: principal.id.toString(), sid: familyId }, 'Issued session tokens');
    return {
      accessToken,
      accessTokenExpiresIn: this.auth.accessTtlSeconds,
      refreshToken,
      refreshTokenExpiresAt,
      persistent,
      sessionId: familyId,
      userId: principal.id,
      role: principal.role,
    };
  }
}
