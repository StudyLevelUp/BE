import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PrismaService } from '../../../prisma/prisma.service';
import { OWNERSHIP_KEY, type OwnershipRequirement } from '../../decorators/resource.decorators';
import { AppException } from '../../errors/app.exception';
import { ErrorCode } from '../../errors/error-codes';
import { OWNERSHIP_RESOLVERS } from './ownership-resolvers';

/**
 * Generic ownership check driven by @CheckOwnership(resource, param).
 * Returns 404 (never 403) for resources owned by someone else, so their
 * existence is not revealed. On success sets `req.ownedResource`.
 */
@Injectable()
export class OwnershipGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requirement = this.reflector.getAllAndOverride<OwnershipRequirement | undefined>(
      OWNERSHIP_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requirement) return true;

    const req = context.switchToHttp().getRequest<Request>();
    if (!req.user) {
      throw AppException.unauthorized(ErrorCode.UNAUTHENTICATED, 'Please log in to continue.');
    }
    const rawId = req.params[requirement.param];
    if (typeof rawId !== 'string') {
      throw new Error(`@CheckOwnership: route has no ":${requirement.param}" param`);
    }

    const owner = await OWNERSHIP_RESOLVERS[requirement.resource](this.prisma, rawId);
    if (!owner || owner.ownerId !== req.user.id) {
      throw AppException.notFound();
    }
    req.ownedResource = { resource: requirement.resource, id: rawId, courseId: owner.courseId };
    return true;
  }
}
