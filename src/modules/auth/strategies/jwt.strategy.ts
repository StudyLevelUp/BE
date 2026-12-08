import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { AccessTokenPayload, AuthUser } from '../../../common/authorization/auth-user';
import { Role } from '../../../common/authorization/role';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { isBigIntId } from '../../../common/utils/ids';
import type { AppConfigService } from '../../../config/config.module';
import { SessionService } from '../sessions/session.service';

const ROLES = new Set<string>(Object.values(Role));

/**
 * Verifies the access token (signature, exp, iss, aud, HS256 only) and that
 * its device session (`sid` = refresh family) is still live, so logout,
 * logout-all, password reset and suspension take effect immediately.
 */
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    @Inject(ConfigService) config: AppConfigService,
    private readonly sessions: SessionService,
  ) {
    const auth = config.get('auth', { infer: true });
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: auth.accessSecret,
      issuer: auth.issuer,
      audience: auth.audience,
      algorithms: ['HS256'],
      ignoreExpiration: false,
    });
  }

  async validate(payload: AccessTokenPayload): Promise<AuthUser> {
    if (!isBigIntId(payload.sub) || !ROLES.has(payload.role) || typeof payload.sid !== 'string') {
      throw AppException.unauthorized(
        ErrorCode.AUTH_TOKEN_INVALID,
        'Your session is not valid. Please log in again.',
      );
    }
    const userId = BigInt(payload.sub);
    if (!(await this.sessions.isFamilyActive(payload.sid, userId))) {
      throw AppException.unauthorized(
        ErrorCode.AUTH_TOKEN_INVALID,
        'Your session has ended. Please log in again.',
      );
    }
    return {
      id: userId,
      role: payload.role,
      sessionId: payload.sid,
      ...(payload.tutorStatus ? { tutorStatus: payload.tutorStatus } : {}),
    };
  }
}
