import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { ExposeId } from '../../../common/serialization/expose';
import { EnrolmentStatus } from '../../../generated/prisma/enums';

/** A student's enrolment in a course (S-ENR-01..04). */
export class EnrolmentDto {
  @ExposeId() id!: bigint;
  @ExposeId() courseId!: bigint;
  @ApiProperty({ enum: EnrolmentStatus }) @Expose() status!: EnrolmentStatus;
  @ApiProperty() @Expose() enrolledAt!: Date;
  @ApiProperty({ nullable: true, type: Date }) @Expose() unenrolledAt!: Date | null;
  @ApiProperty({ nullable: true, type: Date }) @Expose() completedAt!: Date | null;
}
