import { Injectable } from '@nestjs/common';
import { Permission } from './permission.enum';
import { Role } from './role';

const SHARED_SIGNED_IN: readonly Permission[] = [
  Permission.CatalogueRead,
  Permission.AccountReadOwn,
  Permission.AccountUpdateOwn,
];

/**
 * Central role -> permission map (pilot: code, not tables).
 * Guards never read this constant directly; they go through
 * {@link PermissionResolver}, so it can later be loaded from the database
 * without changing any call site.
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  [Role.STUDENT]: [
    ...SHARED_SIGNED_IN,
    Permission.AccountDeleteOwn,
    Permission.ProfileReadOwn,
    Permission.ProfileUpdateOwn,
    Permission.EnrolmentCreate,
    Permission.EnrolmentDeleteOwn,
    Permission.LessonReadEnrolled,
    Permission.ProgressReadOwn,
    Permission.ProgressUpdateOwn,
    Permission.NoteManageOwn,
    Permission.QuizAttempt,
    Permission.ReviewCreate,
    Permission.ReviewUpdateOwn,
    Permission.ReviewDeleteOwn,
    Permission.ReportCreate,
    Permission.FeedbackCreate,
    Permission.OrderCreate,
    Permission.OrderReadOwn,
  ],
  [Role.TUTOR]: [
    ...SHARED_SIGNED_IN,
    Permission.ProfileReadOwn,
    Permission.ProfileUpdateOwn,
    Permission.FeedbackCreate,
    Permission.QualificationManageOwn,
    Permission.CourseCreate,
    Permission.CourseReadOwn,
    Permission.CourseUpdateOwn,
    Permission.CourseDeleteOwn,
    Permission.CourseSubmitOwn,
    Permission.CourseUnpublishOwn,
    Permission.CurriculumManageOwn,
    Permission.MediaUpload,
    Permission.QuizManageOwn,
    Permission.InsightsReadOwn,
    Permission.ReviewReplyOwn,
    Permission.ReportReadOwnCourses,
    Permission.CoursePriceManageOwn,
    Permission.EarningsReadOwn,
  ],
  [Role.ADMIN]: [
    ...SHARED_SIGNED_IN,
    Permission.TutorInvite,
    Permission.TutorApprove,
    Permission.TutorSuspend,
    Permission.QualificationVerify,
    Permission.CourseReview,
    Permission.CoursePublish,
    Permission.ReviewModerate,
    Permission.ReportManage,
    Permission.ContentManage,
    Permission.PricingManage,
    Permission.OrderManage,
  ],
};

/** Source of role permissions. Swap the provider to load them from the DB. */
export abstract class PermissionResolver {
  abstract permissionsFor(role: Role): Promise<ReadonlySet<Permission>>;
}

@Injectable()
export class StaticPermissionResolver extends PermissionResolver {
  private readonly cache = new Map<Role, ReadonlySet<Permission>>(
    (Object.keys(ROLE_PERMISSIONS) as Role[]).map((role) => [
      role,
      new Set(ROLE_PERMISSIONS[role]),
    ]),
  );

  permissionsFor(role: Role): Promise<ReadonlySet<Permission>> {
    return Promise.resolve(this.cache.get(role) ?? new Set<Permission>());
  }
}

/** Pure helper shared by the guard and tests. */
export function hasAllPermissions(
  granted: ReadonlySet<Permission>,
  required: readonly Permission[],
): boolean {
  return required.every((permission) => granted.has(permission));
}
