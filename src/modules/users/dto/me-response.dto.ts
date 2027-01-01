import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import {
  AccountStatus,
  TutorApprovalStatus,
  UiLanguage,
  UserRole,
} from '../../../generated/prisma/enums';
import { ExposeId } from '../../../common/serialization/expose';
import { SerializationGroup } from '../../../common/serialization/serialization';

/** The signed-in account (GET /auth/me and every auth response). */
export class MeResponseDto {
  @ExposeId('User id (decimal string)')
  id!: bigint;

  @ApiProperty({ enum: UserRole })
  @Expose()
  role!: UserRole;

  @ApiProperty({ enum: AccountStatus })
  @Expose()
  accountStatus!: AccountStatus;

  @ApiProperty({ enum: UiLanguage })
  @Expose()
  preferredLanguage!: UiLanguage;

  @ApiPropertyOptional({ example: 'සමන් පෙරේරා', nullable: true })
  @Expose()
  fullName!: string | null;

  @ApiPropertyOptional({ description: 'Tutors only', nullable: true })
  @Expose()
  displayName!: string | null;

  @ApiPropertyOptional({
    enum: TutorApprovalStatus,
    nullable: true,
    description: 'Tutors only (T-AUTH-06)',
  })
  @Expose()
  tutorStatus!: TutorApprovalStatus | null;

  @ApiPropertyOptional({ nullable: true, description: 'Only ever returned to the account owner' })
  @Expose({ groups: [SerializationGroup.Owner] })
  email!: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Only ever returned to the account owner' })
  @Expose({ groups: [SerializationGroup.Owner] })
  phone!: string | null;

  @ApiProperty({ description: 'False for an account that only signs in with Google' })
  @Expose()
  hasPassword!: boolean;

  @ApiProperty()
  @Expose()
  createdAt!: Date;
}
