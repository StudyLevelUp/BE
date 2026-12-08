import type { TutorApprovalStatus } from '../../generated/prisma/enums';
import type { Role } from './role';

/** Claims inside the 15-minute access token. */
export interface AccessTokenPayload {
  sub: string; // user id (BIGINT as decimal string)
  role: Role;
  sid: string; // refresh-token family id = "device session"
  tutorStatus?: TutorApprovalStatus;
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string | string[];
}

/** The authenticated principal attached to `req.user`. */
export interface AuthUser {
  id: bigint;
  role: Role;
  sessionId: string;
  tutorStatus?: TutorApprovalStatus;
}

/** Set by OwnershipGuard once a tutor's ownership of a resource is proven. */
export interface OwnedResourceContext {
  resource: string;
  /** Raw route param (BIGINT decimal string or UUID, depending on the resource). */
  id: string;
  courseId?: bigint;
}

/** Set by EnrolmentGuard once an active enrolment is proven. */
export interface EnrolmentContext {
  enrolmentId: bigint;
  courseId: bigint;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    // Passport types `req.user` as `Express.User`; merge our principal into it.
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface User extends AuthUser {}
    interface Request {
      ownedResource?: OwnedResourceContext;
      enrolment?: EnrolmentContext;
    }
  }
}
