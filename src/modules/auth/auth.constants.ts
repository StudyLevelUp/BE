import { UserRole } from '../../generated/prisma/enums';

/**
 * httpOnly cookies that carry the opaque refresh token (path=/api/v1/auth).
 * One cookie per app/role, so the Student App, the Tutor App and the back
 * office can be signed in side by side in one browser without replacing each
 * other's session (they all talk to the same API host).
 */
export const REFRESH_COOKIE_NAMES: Readonly<Record<UserRole, string>> = {
  [UserRole.STUDENT]: 'al_refresh_student',
  [UserRole.TUTOR]: 'al_refresh_tutor',
  [UserRole.ADMIN]: 'al_refresh_admin',
};
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

/**
 * Web apps say which app they are on /auth/refresh and /auth/logout, so the
 * API reads that app's cookie. Values map to roles below.
 */
export const APP_HEADER = 'x-app';
export const APP_HEADER_ROLES: Readonly<Record<string, UserRole>> = {
  student: UserRole.STUDENT,
  tutor: UserRole.TUTOR,
  backoffice: UserRole.ADMIN,
};

/** Clients that cannot use cookies send this header to get the token in the body. */
export const CLIENT_TYPE_HEADER = 'x-client-type';
export const MOBILE_CLIENT_TYPE = 'mobile';
