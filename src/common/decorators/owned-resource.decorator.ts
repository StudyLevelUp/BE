import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { OwnedResourceContext } from '../authorization/auth-user';

/**
 * The resource OwnershipGuard proved the tutor owns (`@TutorCourseRoute`),
 * including the course it belongs to. Using it without that guard is a
 * programming error.
 */
export const OwnedResource = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): OwnedResourceContext => {
    const owned = ctx.switchToHttp().getRequest<Request>().ownedResource;
    if (!owned) {
      throw new Error(
        '@OwnedResource() needs @TutorCourseRoute() / @CheckOwnership() on the route',
      );
    }
    return owned;
  },
);

/** The id of the course behind an owned resource; throws if it has none. */
export function ownedCourseId(owned: OwnedResourceContext): bigint {
  if (owned.courseId === undefined) {
    throw new Error(`Owned ${owned.resource} has no course`);
  }
  return owned.courseId;
}
