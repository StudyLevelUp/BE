import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { EnrolmentContext } from '../authorization/auth-user';

/**
 * The active enrolment proven by EnrolmentGuard (`@StudentEnrolledRoute`).
 * Using it on a route without that guard is a programming error.
 */
export const CurrentEnrolment = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): EnrolmentContext => {
    const enrolment = ctx.switchToHttp().getRequest<Request>().enrolment;
    if (!enrolment) {
      throw new Error('@CurrentEnrolment() needs @StudentEnrolledRoute() on the same route');
    }
    return enrolment;
  },
);
