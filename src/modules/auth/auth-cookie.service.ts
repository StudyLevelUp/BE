import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import type { AppConfig } from '../../config/app-config';
import type { AppConfigService } from '../../config/config.module';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import type { UserRole } from '../../generated/prisma/enums';
import {
  APP_HEADER,
  APP_HEADER_ROLES,
  CLIENT_TYPE_HEADER,
  MOBILE_CLIENT_TYPE,
  REFRESH_COOKIE_NAMES,
  REFRESH_COOKIE_PATH,
} from './auth.constants';
import type { IssuedTokens } from './sessions/session.service';

export interface PresentedRefreshToken {
  token: string;
  source: 'cookie' | 'body';
  /** The app the token belongs to, when known (cookie name or X-App header). */
  role: UserRole | null;
}

const ALL_ROLES = Object.keys(REFRESH_COOKIE_NAMES) as UserRole[];

/**
 * Refresh-token transport: an httpOnly cookie per app for browsers, the body
 * for `X-Client-Type: mobile`.
 */
@Injectable()
export class AuthCookieService {
  private readonly cookies: AppConfig['cookies'];

  constructor(@Inject(ConfigService) config: AppConfigService) {
    this.cookies = config.get('cookies', { infer: true });
  }

  isMobileClient(req: Request): boolean {
    return req.headers[CLIENT_TYPE_HEADER]?.toString().toLowerCase() === MOBILE_CLIENT_TYPE;
  }

  /**
   * Role named by the `X-App` header, null when the header is absent.
   * An unknown value is a client bug: 400.
   */
  appRole(req: Request): UserRole | null {
    const raw = req.headers[APP_HEADER];
    if (raw === undefined) return null;
    const role = APP_HEADER_ROLES[raw.toString().trim().toLowerCase()];
    if (!role) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        `The ${APP_HEADER} header must be one of: ${Object.keys(APP_HEADER_ROLES).join(', ')}.`,
      );
    }
    return role;
  }

  /**
   * "Stay logged in" (S-AUTH-05) gets a persistent cookie that expires with the
   * session; otherwise a browser-session cookie (the server still enforces 1 day).
   */
  setRefreshCookie(res: Response, tokens: IssuedTokens): void {
    res.cookie(REFRESH_COOKIE_NAMES[tokens.role], tokens.refreshToken, {
      ...this.baseOptions(),
      ...(tokens.persistent ? { expires: tokens.refreshTokenExpiresAt } : {}),
    });
  }

  /** Clears one app's cookie, or every app's cookie when the role is unknown. */
  clearRefreshCookie(res: Response, role: UserRole | null = null): void {
    for (const each of role ? [role] : ALL_ROLES) {
      res.clearCookie(REFRESH_COOKIE_NAMES[each], this.baseOptions());
    }
  }

  /** True when the request carries any app's refresh cookie (CSRF guard, throttling). */
  hasRefreshCookie(req: Request): boolean {
    return ALL_ROLES.some((role) => this.cookieValue(req, role) !== undefined);
  }

  /**
   * The refresh cookie to use: the `X-App` app's cookie, or, without the
   * header, the only refresh cookie present. Several cookies and no header
   * is ambiguous: 400 AUTH_APP_REQUIRED.
   */
  readRefreshCookie(req: Request): { token: string; role: UserRole } | undefined {
    const appRole = this.appRole(req);
    if (appRole) {
      const token = this.cookieValue(req, appRole);
      return token ? { token, role: appRole } : undefined;
    }
    const present = ALL_ROLES.flatMap((role) => {
      const token = this.cookieValue(req, role);
      return token ? [{ token, role }] : [];
    });
    if (present.length > 1) {
      throw AppException.badRequest(
        ErrorCode.AUTH_APP_REQUIRED,
        `Several apps are signed in on this browser; send the ${APP_HEADER} header.`,
      );
    }
    return present[0];
  }

  /** Cookie first; the body token is honoured only for mobile clients. */
  readPresentedToken(req: Request, bodyToken: string | undefined): PresentedRefreshToken | null {
    const fromCookie = this.readRefreshCookie(req);
    if (fromCookie) return { token: fromCookie.token, source: 'cookie', role: fromCookie.role };
    if (bodyToken && this.isMobileClient(req)) {
      return { token: bodyToken, source: 'body', role: this.appRole(req) };
    }
    return null;
  }

  private cookieValue(req: Request, role: UserRole): string | undefined {
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    const value = cookies?.[REFRESH_COOKIE_NAMES[role]];
    return value && value.length > 0 ? value : undefined;
  }

  private baseOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.cookies.secure,
      sameSite: this.cookies.sameSite,
      path: REFRESH_COOKIE_PATH,
      ...(this.cookies.domain ? { domain: this.cookies.domain } : {}),
    };
  }
}
