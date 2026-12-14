import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsEnum, IsIn, IsOptional, Matches, MaxLength } from 'class-validator';
import { PageQueryDto } from '../../../common/dto/pagination.dto';
import { ExposeId, ExposeNested } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';
import {
  CourseStatus,
  ReportStatus,
  ReviewDecision,
  TutorApprovalStatus,
  UserRole,
  VerificationStatus,
} from '../../../generated/prisma/enums';
import { CourseSubmissionDto, ReadinessDto, TutorCourseDto } from '../../courses/dto/course.dto';
import { CurriculumDto } from '../../curriculum/dto/curriculum.dto';
import { CourseReportDto } from '../../insights/dto/insights.dto';
import { QualificationDto } from '../../qualifications/dto/qualification.dto';
import { TutorProfileDto } from '../../tutors/dto/tutor-profile.dto';

const ID_PATTERN = /^[1-9][0-9]{0,18}$/;
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

// ---------------------------------------------------------------------------
// Tutors
// ---------------------------------------------------------------------------

export class CreateTutorInviteDto {
  @ApiProperty({ example: 'new.tutor@example.com' })
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class TutorListQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: TutorApprovalStatus })
  @IsOptional()
  @IsEnum(TutorApprovalStatus)
  approvalStatus?: TutorApprovalStatus;
}

export class BackofficeTutorSummaryDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() email!: string;
  @ApiProperty() @Expose() fullName!: string;
  @ApiProperty() @Expose() displayName!: string;
  @ApiProperty({ enum: TutorApprovalStatus }) @Expose() approvalStatus!: TutorApprovalStatus;
  @ApiProperty({ nullable: true, type: Date }) @Expose() approvedAt!: Date | null;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty() @Expose() courseCount!: number;
  @ApiProperty() @Expose() qualificationCount!: number;
  @ApiProperty({ description: 'Qualifications waiting for verification' })
  @Expose()
  pendingQualificationCount!: number;
}

export class BackofficeCourseRefDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty({ enum: CourseStatus }) @Expose() status!: CourseStatus;
}

/** Everything the team needs to approve a tutor (§8.6, T-QUA-07). */
export class BackofficeTutorDto {
  @ApiProperty({ type: TutorProfileDto, description: 'Includes login and contact e-mail' })
  @ExposeNested(() => TutorProfileDto)
  profile!: TutorProfileDto;
  @ApiProperty({ type: [QualificationDto], description: 'With private supporting documents' })
  @ExposeNested(() => QualificationDto)
  qualifications!: QualificationDto[];
  @ApiProperty({ type: [BackofficeCourseRefDto] })
  @ExposeNested(() => BackofficeCourseRefDto)
  courses!: BackofficeCourseRefDto[];
}

export const VERIFICATION_DECISIONS = [
  VerificationStatus.VERIFIED,
  VerificationStatus.REJECTED,
] as const;
export type VerificationDecision = (typeof VERIFICATION_DECISIONS)[number];

export class VerifyQualificationDto {
  @ApiProperty({ enum: VERIFICATION_DECISIONS })
  @IsIn(VERIFICATION_DECISIONS)
  status!: VerificationDecision;
}

// ---------------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------------

export class PendingSubmissionDto {
  @ExposeId() submissionId!: bigint;
  @ApiProperty() @Expose() submittedAt!: Date;
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() title!: string;
  @ApiProperty() @Expose() slug!: string;
  @ApiProperty({ description: 'Published before: this is a re-review' })
  @Expose()
  wasPublished!: boolean;
  @ExposeId() tutorId!: bigint;
  @ApiProperty() @Expose() tutorDisplayName!: string;
  @ApiProperty({ enum: TutorApprovalStatus }) @Expose() tutorApprovalStatus!: TutorApprovalStatus;
}

/** Who wrote the course under review. */
export class BackofficeCourseTutorDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() displayName!: string;
  @ApiProperty({ enum: TutorApprovalStatus }) @Expose() approvalStatus!: TutorApprovalStatus;
}

export class BackofficeCourseDto {
  @ApiProperty({ type: BackofficeCourseTutorDto })
  @ExposeNested(() => BackofficeCourseTutorDto)
  tutor!: BackofficeCourseTutorDto;
  @ApiProperty({ type: TutorCourseDto })
  @ExposeNested(() => TutorCourseDto)
  course!: TutorCourseDto;
  @ApiProperty({ type: ReadinessDto }) @ExposeNested(() => ReadinessDto) readiness!: ReadinessDto;
  @ApiProperty({ type: CurriculumDto })
  @ExposeNested(() => CurriculumDto)
  curriculum!: CurriculumDto;
  @ApiProperty({ type: [CourseSubmissionDto] })
  @ExposeNested(() => CourseSubmissionDto)
  submissions!: CourseSubmissionDto[];
}

export class CourseDecisionDto {
  @ApiProperty({
    enum: ReviewDecision,
    description: 'APPROVED publishes the course; REJECTED returns it to the tutor as a draft',
  })
  @IsEnum(ReviewDecision)
  decision!: ReviewDecision;

  @ApiPropertyOptional({
    maxLength: 2000,
    description: 'Required unless APPROVED; the tutor sees it',
  })
  @IsOptional()
  @IsSafeText(1, 2000)
  comment?: string;
}

// ---------------------------------------------------------------------------
// Moderation
// ---------------------------------------------------------------------------

export class BackofficeReviewQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'true: only hidden; false: only visible' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  hidden?: boolean;

  @ApiPropertyOptional({ example: '7' })
  @IsOptional()
  @Matches(ID_PATTERN)
  courseId?: string;
}

export class BackofficeReviewDto {
  @ExposeId() id!: bigint;
  @ExposeId() courseId!: bigint;
  @ApiProperty() @Expose() courseTitle!: string;
  @ApiProperty() @Expose() rating!: number;
  @ApiProperty({ nullable: true, type: String }) @Expose() comment!: string | null;
  @ApiProperty({ example: 'Kasun P.' }) @Expose() reviewerName!: string;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) @Expose() hiddenAt!: Date | null;
  @ApiProperty({ nullable: true, type: String }) @Expose() hiddenReason!: string | null;
  @ApiProperty({ nullable: true, type: String, description: "The tutor's reply" })
  @Expose()
  replyBody!: string | null;
}

export class HideReviewDto {
  @ApiProperty({ maxLength: 300, example: 'Personal information about another student' })
  @IsSafeText(1, 300)
  reason!: string;
}

/** The course a report belongs to. */
export class BackofficeReportCourseDto {
  @ExposeId() id!: bigint;
  @ApiProperty() @Expose() title!: string;
}

/** A problem report with its course, so the team can triage across courses. */
export class BackofficeReportDto extends CourseReportDto {
  @ApiProperty({ type: BackofficeReportCourseDto })
  @ExposeNested(() => BackofficeReportCourseDto)
  course!: BackofficeReportCourseDto;
}

export class UpdateReportStatusDto {
  @ApiProperty({ enum: ReportStatus, description: 'RESOLVED and DISMISSED set resolvedAt' })
  @IsEnum(ReportStatus)
  status!: ReportStatus;
}

export class BackofficeReportQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: ReportStatus })
  @IsOptional()
  @IsEnum(ReportStatus)
  status?: ReportStatus;
}

export class FeedbackListQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: [UserRole.STUDENT, UserRole.TUTOR] })
  @IsOptional()
  @IsIn([UserRole.STUDENT, UserRole.TUTOR])
  role?: UserRole;
}

/** Pilot feedback (S-RAT-06) without the sender's identity, only their role. */
export class BackofficeFeedbackDto {
  @ExposeId() id!: bigint;
  @ApiProperty({ enum: UserRole, nullable: true, description: 'Null when the account was deleted' })
  @Expose()
  role!: UserRole | null;
  @ApiProperty({ nullable: true, type: Number }) @Expose() rating!: number | null;
  @ApiProperty() @Expose() message!: string;
  @ApiProperty({ nullable: true, type: String }) @Expose() pageContext!: string | null;
  @ApiProperty() @Expose() createdAt!: Date;
}
