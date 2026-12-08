import { SetMetadata } from '@nestjs/common';
import { Permission } from '../authorization/permission.enum';
import { Role } from '../authorization/role';

export const IS_PUBLIC_KEY = 'auth:isPublic';
export const OPTIONAL_AUTH_KEY = 'auth:optional';
export const ROLES_KEY = 'auth:roles';
export const PERMISSIONS_KEY = 'auth:permissions';
export const APPROVED_TUTOR_ONLY_KEY = 'auth:approvedTutorOnly';

/** No authentication at all (visitors, webhooks with their own signature check). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Attaches `req.user` when a valid access token is present and lets anonymous
 * visitors through otherwise (catalogue "Enrol" vs "Continue", S-ENR-03).
 */
export const OptionalAuth = (): MethodDecorator & ClassDecorator =>
  SetMetadata(OPTIONAL_AUTH_KEY, true);

/** Caller must have one of these roles. */
export const Roles = (...roles: Role[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);

/** Caller's role must grant every listed permission. */
export const RequirePermissions = (
  ...permissions: Permission[]
): MethodDecorator & ClassDecorator => SetMetadata(PERMISSIONS_KEY, permissions);

/** Tutor must be approved by the team (T-AUTH-06): pending tutors edit drafts only. */
export const ApprovedTutorOnly = (): MethodDecorator & ClassDecorator =>
  SetMetadata(APPROVED_TUTOR_ONLY_KEY, true);
