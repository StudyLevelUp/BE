/**
 * Permissions use `resource:action[:scope]`.
 * `:own` / `:enrolled` scopes are re-checked at resource level by
 * OwnershipGuard and EnrolmentGuard; the permission only says the role may
 * perform the action at all.
 */
export enum Permission {
  CatalogueRead = 'catalogue:read',

  AccountReadOwn = 'account:read:own',
  AccountUpdateOwn = 'account:update:own',
  AccountDeleteOwn = 'account:delete:own',
  ProfileReadOwn = 'profile:read:own',
  ProfileUpdateOwn = 'profile:update:own',

  EnrolmentCreate = 'enrolment:create',
  EnrolmentDeleteOwn = 'enrolment:delete:own',
  LessonReadEnrolled = 'lesson:read:enrolled',
  ProgressReadOwn = 'progress:read:own',
  ProgressUpdateOwn = 'progress:update:own',
  NoteManageOwn = 'note:manage:own',
  QuizAttempt = 'quiz:attempt',
  ReviewCreate = 'review:create',
  ReviewUpdateOwn = 'review:update:own',
  ReviewDeleteOwn = 'review:delete:own',
  ReportCreate = 'report:create',
  FeedbackCreate = 'feedback:create',
  OrderCreate = 'order:create',
  OrderReadOwn = 'order:read:own',

  QualificationManageOwn = 'qualification:manage:own',
  CourseCreate = 'course:create',
  CourseReadOwn = 'course:read:own',
  CourseUpdateOwn = 'course:update:own',
  CourseDeleteOwn = 'course:delete:own',
  CourseSubmitOwn = 'course:submit:own',
  CourseUnpublishOwn = 'course:unpublish:own',
  CurriculumManageOwn = 'curriculum:manage:own',
  MediaUpload = 'media:upload',
  QuizManageOwn = 'quiz:manage:own',
  InsightsReadOwn = 'insights:read:own',
  ReviewReplyOwn = 'review:reply:own',
  ReportReadOwnCourses = 'report:read:own-courses',
  CoursePriceManageOwn = 'course:price:own',
  EarningsReadOwn = 'earnings:read:own',

  TutorInvite = 'tutor:invite',
  TutorApprove = 'tutor:approve',
  TutorSuspend = 'tutor:suspend',
  QualificationVerify = 'qualification:verify',
  CourseReview = 'course:review',
  CoursePublish = 'course:publish',
  ReviewModerate = 'review:moderate',
  ReportManage = 'report:manage',
  ContentManage = 'content:manage',
  PricingManage = 'pricing:manage',
  OrderManage = 'order:manage',
}
