import { Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto } from '../../common/serialization/serialization';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { ImageUploadService } from '../media/images/image-upload.service';
import { MediaUrlService } from '../media/media-url.service';
import { StudentProfileDto, type UpdateStudentProfileDto } from './dto/student-profile.dto';

const profileSelect = {
  id: true,
  fullName: true,
  alYear: true,
  medium: true,
  stream: true,
  createdAt: true,
  school: { select: { id: true, name: true, districtId: true } },
  district: { select: { id: true, nameEn: true, nameSi: true } },
  photoFile: { select: { storageKey: true } },
  user: { select: { email: true, phone: true, preferredLanguage: true } },
} satisfies Prisma.StudentProfileSelect;

/** Student profile (S-PRO-01..04): only ever the caller's own. */
@Injectable()
export class StudentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImageUploadService,
    private readonly mediaUrls: MediaUrlService,
  ) {}

  async getProfile(studentId: bigint): Promise<StudentProfileDto> {
    return this.loadProfile(this.prisma, studentId);
  }

  /**
   * S-PRO-02/04. A new school name is found or created in the district
   * (DESIGN A17); changing the district without a school name clears a
   * school that belongs to the old district.
   */
  async updateProfile(studentId: bigint, dto: UpdateStudentProfileDto): Promise<StudentProfileDto> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.studentProfile.findUniqueOrThrow({
        where: { id: studentId },
        select: { districtId: true, schoolId: true, school: { select: { districtId: true } } },
      });

      const districtId = dto.districtId === undefined ? current.districtId : dto.districtId;
      if (dto.districtId != null) {
        const district = await tx.district.findUnique({
          where: { id: dto.districtId },
          select: { id: true },
        });
        if (!district) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            'Please choose a district from the list.',
            [{ field: 'districtId', messages: ['Unknown district.'] }],
          );
        }
      }

      let schoolId = current.schoolId;
      if (dto.schoolName === null) {
        schoolId = null;
      } else if (dto.schoolName !== undefined) {
        if (districtId === null) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            'Choose the district of your school.',
            [{ field: 'districtId', messages: ['Choose the district of your school.'] }],
          );
        }
        const name = dto.schoolName.normalize('NFC');
        const school = await tx.school.upsert({
          where: { name_districtId: { name, districtId } },
          create: { name, districtId },
          update: {},
          select: { id: true },
        });
        schoolId = school.id;
      } else if (current.school && current.school.districtId !== districtId) {
        schoolId = null;
      }

      await tx.studentProfile.update({
        where: { id: studentId },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
          ...(dto.alYear !== undefined ? { alYear: dto.alYear } : {}),
          ...(dto.medium !== undefined ? { medium: dto.medium } : {}),
          ...(dto.stream !== undefined ? { stream: dto.stream } : {}),
          districtId,
          schoolId,
        },
      });
      if (dto.preferredLanguage !== undefined) {
        await tx.user.update({
          where: { id: studentId },
          data: { preferredLanguage: dto.preferredLanguage },
        });
      }
      return this.loadProfile(tx, studentId);
    });
  }

  /** S-PRO-03: replaces the photo; the old file is deleted after the change commits. */
  async setPhoto(
    studentId: bigint,
    file: Express.Multer.File | undefined,
  ): Promise<StudentProfileDto> {
    const stored = await this.images.store(studentId, 'students', file);
    let result: { profile: StudentProfileDto; previousFileId: bigint | null };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const current = await tx.studentProfile.findUniqueOrThrow({
          where: { id: studentId },
          select: { photoFileId: true },
        });
        const fileId = await this.images.createRecord(tx, studentId, stored);
        await tx.studentProfile.update({ where: { id: studentId }, data: { photoFileId: fileId } });
        return {
          profile: await this.loadProfile(tx, studentId),
          previousFileId: current.photoFileId,
        };
      });
    } catch (error) {
      await this.images.discard(stored);
      throw error;
    }
    if (result.previousFileId !== null) await this.images.removeFiles([result.previousFileId]);
    return result.profile;
  }

  async removePhoto(studentId: bigint): Promise<StudentProfileDto> {
    const current = await this.prisma.studentProfile.findUniqueOrThrow({
      where: { id: studentId },
      select: { photoFileId: true },
    });
    if (current.photoFileId !== null) {
      await this.prisma.studentProfile.update({
        where: { id: studentId },
        data: { photoFileId: null },
      });
      await this.images.removeFiles([current.photoFileId]);
    }
    return this.getProfile(studentId);
  }

  private async loadProfile(db: PrismaTx, studentId: bigint): Promise<StudentProfileDto> {
    const profile = await db.studentProfile.findUnique({
      where: { id: studentId },
      select: profileSelect,
    });
    if (!profile) throw AppException.notFound('We could not find your profile.');
    const { user, photoFile, ...rest } = profile;
    return toDto(StudentProfileDto, {
      ...rest,
      email: user.email,
      phone: user.phone,
      preferredLanguage: user.preferredLanguage,
      photoUrl: await this.mediaUrls.viewUrl(photoFile),
    });
  }
}
