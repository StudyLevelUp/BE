import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE, Reflector } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';
import { PermissionResolver, StaticPermissionResolver } from './authorization/permissions';
import { AllExceptionsFilter } from './filters/all-exceptions.filter';
import { CourseEditableGuard, CourseEditPolicy } from './guards/course-editable.guard';
import { EnrolmentGuard } from './guards/enrolment.guard';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { OwnershipGuard } from './guards/ownership/ownership.guard';
import { PermissionsGuard } from './guards/permissions.guard';
import { RolesGuard } from './guards/roles.guard';
import { TutorApprovedGuard } from './guards/tutor-approved.guard';
import { createValidationPipe } from './pipes/validation';
import { createClassSerializerInterceptor } from './serialization/serialization';

/**
 * Cross-cutting request pipeline. APP_GUARD providers run in registration
 * order, so the order below is the security model:
 *
 *  1. ThrottlerGuard        rate limits (default + named auth/heartbeat)
 *  2. JwtAuthGuard          authenticate (skips @Public, tolerates @OptionalAuth)
 *  3. RolesGuard            @Roles
 *  4. PermissionsGuard      @RequirePermissions via the role -> permission map
 *  5. OwnershipGuard        @CheckOwnership -> 404 for others' resources
 *  6. CourseEditableGuard   @CourseEdit -> course status rules
 *  7. TutorApprovedGuard    @ApprovedTutorOnly
 *  8. EnrolmentGuard        @RequireEnrolment
 *
 * Every guard is a no-op on routes without its decorator, so composed
 * decorators cannot change the order.
 */
@Global()
@Module({
  providers: [
    { provide: PermissionResolver, useClass: StaticPermissionResolver },
    CourseEditPolicy,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: OwnershipGuard },
    { provide: APP_GUARD, useClass: CourseEditableGuard },
    { provide: APP_GUARD, useClass: TutorApprovedGuard },
    { provide: APP_GUARD, useClass: EnrolmentGuard },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    {
      provide: APP_INTERCEPTOR,
      inject: [Reflector],
      useFactory: createClassSerializerInterceptor,
    },
  ],
  exports: [PermissionResolver, CourseEditPolicy],
})
export class CommonModule {}
