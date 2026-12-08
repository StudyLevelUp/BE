import { SetMetadata } from '@nestjs/common';
import type { OwnedResourceType } from '../guards/ownership/ownership-resolvers';
import type { EnrolmentResourceType } from '../guards/enrolment.guard';

export const OWNERSHIP_KEY = 'resource:ownership';
export const ENROLMENT_KEY = 'resource:enrolment';
export const COURSE_EDIT_KEY = 'resource:courseEdit';

export interface OwnershipRequirement {
  resource: OwnedResourceType;
  param: string;
}

export interface EnrolmentRequirement {
  resource: EnrolmentResourceType;
  param: string;
}

/**
 * - `text`: typo-level edits (titles, descriptions); allowed while PUBLISHED.
 * - `structure`: add/delete/reorder/replace content; blocked while PUBLISHED.
 * Both are blocked while SUBMITTED (T-PUB-02, T-PUB-05).
 */
export type CourseEditKind = 'text' | 'structure';

/**
 * The route param `param` identifies a `resource` that must belong to the
 * calling tutor (directly or through its course). Others' resources get 404.
 */
export const CheckOwnership = (resource: OwnedResourceType, param: string): MethodDecorator =>
  SetMetadata(OWNERSHIP_KEY, { resource, param } satisfies OwnershipRequirement);

/** The calling student must be actively enrolled in the course owning the resource. */
export const RequireEnrolment = (resource: EnrolmentResourceType, param: string): MethodDecorator =>
  SetMetadata(ENROLMENT_KEY, { resource, param } satisfies EnrolmentRequirement);

/** Course-state check for edits; needs @CheckOwnership on the same route. */
export const CourseEdit = (kind: CourseEditKind): MethodDecorator =>
  SetMetadata(COURSE_EDIT_KEY, kind);
