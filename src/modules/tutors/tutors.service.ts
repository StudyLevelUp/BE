import { Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto } from '../../common/serialization/serialization';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { CatalogueService } from '../catalogue/catalogue.service';
import type { TutorPublicProfileDto } from '../catalogue/dto/public-content.dto';
import { ImageUploadService } from '../media/images/image-upload.service';
import { MediaUrlService } from '../media/media-url.service';
import { TutorProfileDto, type UpdateTutorProfileDto } from './dto/tutor-profile.dto';

const profileSelect = {
  id: true,
  fullName: true,
  displayName: true,
  bio: true,
  teachingExperienceYears: true,
  teachingExperience: true,
  contactEmail: true,
  approvalStatus: true,
  approvedAt: true,
  updatedAt: true,
  photoFile: { select: { storageKey: true } },
  user: { select: { email: true } },
  subjects: { select: { subject: true }, orderBy: { subjectId: 'asc' } },
  socialLinks: { select: { platform: true, url: true }, orderBy: { platform: 'asc' } },
} satisfies Prisma.TutorProfileSelect;

/**
 * The tutor's own profile (T-PRO-01..05). Contact details (login e-mail,
 * contact e-mail) are only ever returned to the tutor themself.
 */
@Injectable()
export class TutorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImageUploadService,
    private readonly mediaUrls: MediaUrlService,
    private readonly catalogue: CatalogueService,
  ) {}

  getProfile(tutorId: bigint): Promise<TutorProfileDto> {
    return this.loadProfile(this.prisma, tutorId);
  }

  async updateProfile(tutorId: bigint, dto: UpdateTutorProfileDto): Promise<TutorProfileDto> {
    if (dto.socialLinks) {
      const platforms = dto.socialLinks.map((link) => link.platform);
      if (new Set(platforms).size !== platforms.length) {
        throw AppException.badRequest(ErrorCode.VALIDATION_FAILED, 'Add one link per platform.', [
          { field: 'socialLinks', messages: ['Each platform can appear once.'] },
        ]);
      }
    }
    return this.prisma.$transaction(async (tx) => {
      if (dto.subjectIds) {
        const found = await tx.subject.count({
          where: { id: { in: dto.subjectIds }, isActive: true },
        });
        if (found !== dto.subjectIds.length) {
          throw AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            'Choose subjects from the list.',
            [{ field: 'subjectIds', messages: ['Unknown subject.'] }],
          );
        }
        await tx.tutorSubject.deleteMany({ where: { tutorId } });
        await tx.tutorSubject.createMany({
          data: dto.subjectIds.map((subjectId) => ({ tutorId, subjectId })),
        });
      }
      if (dto.socialLinks) {
        await tx.tutorSocialLink.deleteMany({ where: { tutorId } });
        await tx.tutorSocialLink.createMany({
          data: dto.socialLinks.map((link) => ({
            tutorId,
            platform: link.platform,
            url: link.url,
          })),
        });
      }
      await tx.tutorProfile.update({
        where: { id: tutorId },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
          ...(dto.displayName !== undefined ? { displayName: dto.displayName } : {}),
          ...(dto.bio !== undefined ? { bio: dto.bio } : {}),
          ...(dto.teachingExperienceYears !== undefined
            ? { teachingExperienceYears: dto.teachingExperienceYears }
            : {}),
          ...(dto.teachingExperience !== undefined
            ? { teachingExperience: dto.teachingExperience }
            : {}),
          ...(dto.contactEmail !== undefined
            ? { contactEmail: dto.contactEmail === null ? null : dto.contactEmail.toLowerCase() }
            : {}),
        },
      });
      return this.loadProfile(tx, tutorId);
    });
  }

  /** T-PRO-02: replaces the photo; the old file is deleted after the change commits. */
  async setPhoto(tutorId: bigint, file: Express.Multer.File | undefined): Promise<TutorProfileDto> {
    const stored = await this.images.store(tutorId, 'tutors', file);
    return this.images.commitStoredFile(tutorId, stored, async (tx, fileId) => {
      const current = await tx.tutorProfile.findUniqueOrThrow({
        where: { id: tutorId },
        select: { photoFileId: true },
      });
      await tx.tutorProfile.update({ where: { id: tutorId }, data: { photoFileId: fileId } });
      return { value: await this.loadProfile(tx, tutorId), replacedFileId: current.photoFileId };
    });
  }

  async removePhoto(tutorId: bigint): Promise<TutorProfileDto> {
    const current = await this.prisma.tutorProfile.findUniqueOrThrow({
      where: { id: tutorId },
      select: { photoFileId: true },
    });
    if (current.photoFileId !== null) {
      await this.prisma.tutorProfile.update({
        where: { id: tutorId },
        data: { photoFileId: null },
      });
      await this.images.removeFiles([current.photoFileId]);
    }
    return this.getProfile(tutorId);
  }

  /** T-PRO-04/05: my public page exactly as students see it, even before approval. */
  previewPublicProfile(tutorId: bigint): Promise<TutorPublicProfileDto> {
    return this.catalogue.getTutorProfile(tutorId, { ownPreview: true });
  }

  private async loadProfile(db: PrismaTx, tutorId: bigint): Promise<TutorProfileDto> {
    const profile = await db.tutorProfile.findUniqueOrThrow({
      where: { id: tutorId },
      select: profileSelect,
    });
    return toDto(TutorProfileDto, {
      ...profile,
      email: profile.user.email,
      photoUrl: await this.mediaUrls.viewUrl(profile.photoFile),
      subjects: profile.subjects.map((row) => row.subject),
    });
  }
}
