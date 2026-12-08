import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Request, Response } from 'express';
import type { AppConfig } from '../../config/app-config';
import type { AppConfigService } from '../../config/config.module';
import {
  CLIENT_TYPE_HEADER,
  MOBILE_CLIENT_TYPE,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
} from './auth.constants';
import type { IssuedTokens } from './sessions/session.service';

export interface PresentedRefreshToken {
  token: string;
  source: 'cookie' | 'body';
}

/** Refresh-token transport: httpOnly cookie for browsers, body for `X-Client-Type: mobile`. */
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
   * "Stay logged in" (S-AUTH-05) gets a persistent cookie that expires with the
   * session; otherwise a browser-session cookie (the server still enforces 1 day).
   */
  setRefreshCookie(res: Response, tokens: IssuedTokens): void {
    res.cookie(REFRESH_COOKIE_NAME, tokens.refreshToken, {
      ...this.baseOptions(),
      ...(tokens.persistent ? { expires: tokens.refreshTokenExpiresAt } : {}),
    });
  }

  clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE_NAME, this.baseOptions());
  }

  readRefreshCookie(req: Request): string | undefined {
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    const value = cookies?.[REFRESH_COOKIE_NAME];
    return value && value.length > 0 ? value : undefined;
  }

  /** Cookie first; the body token is honoured only for mobile clients. */
  readPresentedToken(req: Request, bodyToken: string | undefined): PresentedRefreshToken | null {
    const fromCookie = this.readRefreshCookie(req);
    if (fromCookie) return { token: fromCookie, source: 'cookie' };
    if (bodyToken && this.isMobileClient(req)) return { token: bodyToken, source: 'body' };
    return null;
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
