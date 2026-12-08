import { TutorApprovalStatus, UserRole } from '../../generated/prisma/enums';

/** Application roles. Visitors are anonymous and have no role. */
export const Role = UserRole;
export type Role = UserRole;

export { TutorApprovalStatus };
