import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import type { AppConfigService } from '../../../config/config.module';
import { AuthCookieService } from '../auth-cookie.service';

/** Origin of the request: the Origin header, or the origin of Referer. */
export function requestOrigin(req: Request): string | undefined {
  const origin = req.headers.origin;
  if (origin) return origin;
  const referer = req.headers.referer;
  if (!referer) return undefined;
  try {
    return new URL(referer).origin;
  } catch {
    return undefined;
  }
}

/**
 * CSRF defence for cookie-authenticated endpoints (/auth/refresh, /auth/logout).
 * SameSite is the first line; this guard is the second: when the refresh
 * cookie is about to be used, the request must come from an allow-listed
 * app origin. Requests carrying `X-Client-Type: mobile` skip the check: a
 * custom header cannot be sent cross-origin without a CORS preflight, which
 * the allow-list refuses, so such a request cannot be forged by a web page.
 */
@Injectable()
export class TrustedOriginGuard implements CanActivate {
  private readonly allowed: ReadonlySet<string>;

  constructor(
    @Inject(ConfigService) config: AppConfigService,
    private readonly cookies: AuthCookieService,
  ) {
    this.allowed = new Set(config.get('cors', { infer: true }).origins);
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (this.cookies.isMobileClient(req) || !this.cookies.readRefreshCookie(req)) return true;

    const origin = requestOrigin(req);
    if (!origin || !this.allowed.has(origin)) {
      throw AppException.forbidden(
        ErrorCode.AUTH_ORIGIN_REJECTED,
        'This request did not come from a trusted app.',
      );
    }
    return true;
  }
}
