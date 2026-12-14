import { applyDecorators } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Permission } from '../authorization/permission.enum';
import { Role } from '../authorization/role';
import type { OwnedResourceType } from '../guards/ownership/ownership-resolvers';
import type { EnrolmentResourceType } from '../guards/enrolment.guard';
import { ErrorResponseDto } from '../dto/error-response.dto';
import { ApprovedTutorOnly, RequirePermissions, Roles } from './auth.decorators';
import {
  CheckOwnership,
  CourseEdit,
  type CourseEditKind,
  RequireEnrolment,
} from './resource.decorators';

const authenticated = () =>
  applyDecorators(
    ApiBearerAuth('access-token'),
    ApiUnauthorizedResponse({
      type: ErrorResponseDto,
      description: 'Missing or expired access token',
    }),
    ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Role or permission not granted' }),
  );

/** Student-only route with the given permissions. */
export const StudentRoute = (...permissions: Permission[]) =>
  applyDecorators(Roles(Role.STUDENT), RequirePermissions(...permissions), authenticated());

/** Student route on content of a course the student must be enrolled in (§5.2). */
export const StudentEnrolledRoute = (
  resource: EnrolmentResourceType,
  param: string,
  ...permissions: Permission[]
) =>
  applyDecorators(
    StudentRoute(...permissions),
    RequireEnrolment(resource, param),
    // Handlers that read the enrolment instead of the param would otherwise leave it out of the spec.
    ApiParam({ name: param, schema: { type: 'integer', format: 'int64' } }),
    ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Not found or not visible' }),
  );

/** Tutor-only route with the given permissions. */
export const TutorRoute = (...permissions: Permission[]) =>
  applyDecorators(Roles(Role.TUTOR), RequirePermissions(...permissions), authenticated());

export interface TutorResourceRouteOptions {
  /** Resource the route param identifies; defaults to `course`. */
  resource?: OwnedResourceType;
  /** Route param holding the id; defaults to `courseId`. */
  param?: string;
  permissions: Permission[];
  /** Course-state rule for edits (T-PUB-02/05). Omit for reads. */
  edit?: CourseEditKind;
  /** Only approved tutors (T-AUTH-06). */
  approvedOnly?: boolean;
}

/**
 * Tutor route on a resource they must own, e.g.
 * `@TutorCourseRoute({ resource: 'lesson', param: 'lessonId', permissions: [...], edit: 'structure' })`.
 * Guard order is fixed globally: roles -> permissions -> ownership (404) ->
 * course state -> approval.
 */
export const TutorCourseRoute = (options: TutorResourceRouteOptions) => {
  const decorators: MethodDecorator[] = [
    TutorRoute(...options.permissions),
    CheckOwnership(options.resource ?? 'course', options.param ?? 'courseId'),
    ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Not found or not yours' }),
  ];
  if (options.edit) decorators.push(CourseEdit(options.edit));
  if (options.approvedOnly) decorators.push(ApprovedTutorOnly());
  return applyDecorators(...decorators);
};

/** Back-office route (team only, §8.6). */
export const AdminRoute = (...permissions: Permission[]) =>
  applyDecorators(Roles(Role.ADMIN), RequirePermissions(...permissions), authenticated());

/** Any signed-in role. */
export const SignedInRoute = (...permissions: Permission[]) =>
  applyDecorators(RequirePermissions(...permissions), authenticated());
