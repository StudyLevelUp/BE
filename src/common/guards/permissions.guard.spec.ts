import { type ExecutionContext, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from '../authorization/auth-user';
import { Permission } from '../authorization/permission.enum';
import { ROLE_PERMISSIONS, StaticPermissionResolver } from '../authorization/permissions';
import { Role } from '../authorization/role';
import { RequirePermissions } from '../decorators/auth.decorators';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';
import { PermissionsGuard } from './permissions.guard';

@RequirePermissions(Permission.CatalogueRead)
class TestController {
  open(): void {}

  @RequirePermissions(Permission.EnrolmentCreate)
  enrol(): void {}

  @RequirePermissions(Permission.CourseReview, Permission.CoursePublish)
  decide(): void {}

  @RequirePermissions()
  noneListed(): void {}
}

class UndecoratedController {
  open(): void {}
}

type Handler = keyof TestController;

function contextFor(
  user: AuthUser | undefined,
  handler: () => void,
  cls: new () => object = TestController,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

const userWith = (role: Role): AuthUser => ({ id: 1n, role, sessionId: 'session' });
const guard = new PermissionsGuard(new Reflector(), new StaticPermissionResolver());
const check = (role: Role | undefined, handler: Handler) =>
  guard.canActivate(
    contextFor(role ? userWith(role) : undefined, TestController.prototype[handler]),
  );

async function rejection(promise: Promise<boolean>): Promise<AppException> {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof AppException)) throw new Error('Expected an AppException');
  return error;
}

describe('PermissionsGuard', () => {
  it('allows routes without required permissions', async () => {
    await expect(
      guard.canActivate(
        contextFor(undefined, UndecoratedController.prototype.open, UndecoratedController),
      ),
    ).resolves.toBe(true);
    await expect(check(undefined, 'noneListed')).resolves.toBe(true);
  });

  it('uses the method permissions over the class permissions', async () => {
    await expect(check(Role.STUDENT, 'enrol')).resolves.toBe(true);
    const error = await rejection(check(Role.TUTOR, 'enrol'));
    expect(error.getStatus()).toBe(HttpStatus.FORBIDDEN);
    expect(error.code).toBe(ErrorCode.PERMISSION_DENIED);
  });

  it('falls back to the class permissions', async () => {
    for (const role of [Role.STUDENT, Role.TUTOR, Role.ADMIN]) {
      await expect(check(role, 'open')).resolves.toBe(true);
    }
  });

  it('requires every listed permission', async () => {
    await expect(check(Role.ADMIN, 'decide')).resolves.toBe(true);
    await expect(rejection(check(Role.TUTOR, 'decide'))).resolves.toMatchObject({
      code: ErrorCode.PERMISSION_DENIED,
    });
  });

  it('answers 401 when nobody is signed in', async () => {
    const error = await rejection(check(undefined, 'enrol'));
    expect(error.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
    expect(error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });
});

describe('ROLE_PERMISSIONS', () => {
  it('keeps back-office permissions away from students and tutors', () => {
    const backOffice = ROLE_PERMISSIONS[Role.ADMIN].filter(
      (permission) => permission !== Permission.CatalogueRead && !permission.includes(':own'),
    );
    for (const role of [Role.STUDENT, Role.TUTOR]) {
      for (const permission of backOffice) {
        expect(ROLE_PERMISSIONS[role]).not.toContain(permission);
      }
    }
  });

  it('keeps student learning permissions away from tutors and admins', () => {
    for (const role of [Role.TUTOR, Role.ADMIN]) {
      expect(ROLE_PERMISSIONS[role]).not.toContain(Permission.LessonReadEnrolled);
      expect(ROLE_PERMISSIONS[role]).not.toContain(Permission.QuizAttempt);
    }
  });
});
