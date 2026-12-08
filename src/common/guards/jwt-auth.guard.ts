import { ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { IS_PUBLIC_KEY, OPTIONAL_AUTH_KEY } from '../decorators/auth.decorators';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

/**
 * Global guard: every route needs a valid access token unless marked
 * @Public(). On @OptionalAuth() routes a visitor without an Authorization
 * header passes anonymously. A token that is present but invalid or expired
 * still gets 401, so clients know to refresh.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  override canActivate(context: ExecutionContext) {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }
    if (this.reflector.getAllAndOverride<boolean>(OPTIONAL_AUTH_KEY, targets)) {
      const req = context.switchToHttp().getRequest<Request>();
      if (!req.headers.authorization) return true;
    }
    return super.canActivate(context);
  }

  // Signature fixed by @nestjs/passport; parameters are typed `any` upstream.
  override handleRequest<TUser>(err: unknown, user: TUser | false): TUser {
    if (err || !user) {
      throw AppException.unauthorized(
        ErrorCode.AUTH_TOKEN_INVALID,
        'Your session has expired. Please log in again.',
      );
    }
    return user;
  }
}
