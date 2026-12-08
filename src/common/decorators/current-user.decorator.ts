import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../authorization/auth-user';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

/**
 * `@CurrentUser()` -> AuthUser, `@CurrentUser('id')` -> bigint.
 * On @OptionalAuth routes use `@CurrentUser({ optional: true })`, which
 * returns undefined for visitors.
 */
export const CurrentUser = createParamDecorator(
  (data: keyof AuthUser | { optional: true } | undefined, ctx: ExecutionContext) => {
    const user = ctx.switchToHttp().getRequest<Request>().user;
    if (typeof data === 'object') {
      return user;
    }
    if (!user) {
      throw AppException.unauthorized(ErrorCode.UNAUTHENTICATED, 'Please log in to continue.');
    }
    return data ? user[data] : user;
  },
);
