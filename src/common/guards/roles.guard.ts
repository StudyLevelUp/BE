import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Role } from '../authorization/role';
import { ROLES_KEY } from '../decorators/auth.decorators';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

/** Enforces @Roles(...). Routes without the decorator are not restricted by role. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;

    const user = context.switchToHttp().getRequest<Request>().user;
    if (!user) {
      throw AppException.unauthorized(ErrorCode.UNAUTHENTICATED, 'Please log in to continue.');
    }
    if (!roles.includes(user.role)) {
      throw AppException.forbidden(ErrorCode.FORBIDDEN, 'Your account type cannot do this.');
    }
    return true;
  }
}
