import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Permission } from '../authorization/permission.enum';
import { hasAllPermissions, PermissionResolver } from '../authorization/permissions';
import { PERMISSIONS_KEY } from '../decorators/auth.decorators';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

/** Enforces @RequirePermissions(...) against the central role -> permission map. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissions: PermissionResolver,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<Permission[] | undefined>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const user = context.switchToHttp().getRequest<Request>().user;
    if (!user) {
      throw AppException.unauthorized(ErrorCode.UNAUTHENTICATED, 'Please log in to continue.');
    }
    const granted = await this.permissions.permissionsFor(user.role);
    if (!hasAllPermissions(granted, required)) {
      throw AppException.forbidden(
        ErrorCode.PERMISSION_DENIED,
        'You do not have permission to do this.',
      );
    }
    return true;
  }
}
