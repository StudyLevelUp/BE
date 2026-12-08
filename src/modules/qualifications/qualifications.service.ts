import { Injectable } from '@nestjs/common';
import type { ReorderDto } from '../../common/dto/reorder.dto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto, toDtos } from '../../common/serialization/serialization';
import { colomboDate } from '../../common/utils/dates';
import type { Prisma } from '../../generated/prisma/client';
import { VerificationStatus } from '../../generated/prisma/enums';
import { closeGap, nextPosition, reorder } from '../../prisma/ordered-lists';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { DocumentUploadService } from '../media/documents/document-upload.service';
import { ImageUploadService } from '../media/images/image-upload.service';
import { MediaUrlService } from '../media/media-url.service';
import {
  type CreateQualificationDto,
  QualificationDto,
  type SaveAchievementDto,
  TutorAchievementDto,
  type UpdateAchievementDto,
  type UpdateQualificationDto,
} from './dto/qualification.dto';
import { achievementYearProblems, qualificationYearProblems } from './qualification-rules';

/** At most this many supporting documents per qualification. */
const MAX_DOCUMENTS = 5;

const qualificationSelect = {
  id: true,
  qualificationType: true,
  title: true,
  institution: true,
  fieldOfStudy: true,
  startYear: true,
  endYear: true,
  isCurrentlyStudying: true,
  description: true,
  sortOrder: true,
  verificationStatus: true,
  verifiedAt: true,
  documents: {
    orderBy: { uploadedAt: 'asc' },
    select: {
      id: true,
      uploadedAt: true,
      file: {
        select: { storageKey: true, originalFilename: true, mimeType: true, sizeBytes: true },
      },
    },
  },
} satisfies Prisma.TutorQualificationSelect;

type QualificationRow = Prisma.TutorQualificationGetPayload<{ select: typeof qualificationSelect }>;

/** Fields whose change invalidates a verification (the team checked them). */
const VERIFIED_FIELDS = [
  'qualificationType',
  'title',
  'institution',
  'fieldOfStudy',
  'startYear',
  'endYear',
  'isCurrentlyStudying',
] as const;

function currentYear(): number {
  return colomboDate(new Date()).getUTCFullYear();
}

function assertNoProblems(problems: { field: string; messages: string[] }[]): void {
  if (problems.length > 0) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      problems[0]?.messages[0] ?? 'Check the years.',
      problems,
    );
  }
}

/**
 * Qualifications (T-QUA-01..08) and achievements (T-QUA-09) of the signed-in
 * tutor. Supporting documents (T-QUA-06) are private: only the tutor (and
 * the team, Phase 6) can download them; public profiles show the verified
 * badge only. Ownership of `:qualificationId` / `:achievementId` is checked by
 * the route guard (404 for others').
 */
@Injectable()
export class QualificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: DocumentUploadService,
    private readonly images: ImageUploadService,
    private readonly mediaUrls: MediaUrlService,
  ) {}

  async list(tutorId: bigint): Promise<QualificationDto[]> {
    const rows = await this.prisma.tutorQualification.findMany({
      where: { tutorId },
      orderBy: { sortOrder: 'asc' },
      select: qualificationSelect,
    });
    return Promise.all(rows.map((row) => this.toDto(row)));
  }

  async create(tutorId: bigint, dto: CreateQualificationDto): Promise<QualificationDto> {
    const years = {
      startYear: dto.startYear,
      endYear: dto.endYear ?? null,
      isCurrentlyStudying: dto.isCurrentlyStudying ?? false,
    };
    assertNoProblems(qualificationYearProblems(years, currentYear()));
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.tutorQualification.create({
        data: {
          tutorId,
          qualificationType: dto.qualificationType,
          title: dto.title,
          institution: dto.institution,
          fieldOfStudy: dto.fieldOfStudy ?? null,
          description: dto.description ?? null,
          ...years,
          sortOrder: await nextPosition(tx, 'qualifications', tutorId),
        },
        select: qualificationSelect,
      });
      return this.toDto(row);
    });
  }

  /**
   * Back office (T-QUA-07): the team's verdict. Verifying stamps
   * `verified_at`; rejecting clears it. Editing the facts later sends a
   * verified qualification back for checking (see update).
   */
  async setVerification(
    qualificationId: bigint,
    status: typeof VerificationStatus.VERIFIED | typeof VerificationStatus.REJECTED,
  ): Promise<QualificationDto> {
    const row = await this.prisma.tutorQualification.update({
      where: { id: qualificationId },
      data: {
        verificationStatus: status,
        verifiedAt: status === VerificationStatus.VERIFIED ? new Date() : null,
      },
      select: qualificationSelect,
    });
    return this.toDto(row);
  }

  async update(qualificationId: bigint, dto: UpdateQualificationDto): Promise<QualificationDto> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.tutorQualification.findUniqueOrThrow({
        where: { id: qualificationId },
        select: { ...qualificationSelect, _count: { select: { documents: true } } },
      });
      // Switching to "currently studying" clears the end year unless one is sent.
      const isCurrentlyStudying = dto.isCurrentlyStudying ?? current.isCurrentlyStudying;
      const endYear =
        dto.endYear !== undefined ? dto.endYear : isCurrentlyStudying ? null : current.endYear;
      const years = { startYear: dto.startYear ?? current.startYear, endYear, isCurrentlyStudying };
      assertNoProblems(qualificationYearProblems(years, currentYear()));

      const changesVerifiedFacts = VERIFIED_FIELDS.some((field) => {
        const next = field in years ? years[field as keyof typeof years] : dto[field];
        return next !== undefined && next !== current[field];
      });
      const needsReverification =
        changesVerifiedFacts && current.verificationStatus !== VerificationStatus.UNVERIFIED;

      const row = await tx.tutorQualification.update({
        where: { id: qualificationId },
        data: {
          ...(dto.qualificationType !== undefined
            ? { qualificationType: dto.qualificationType }
            : {}),
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.institution !== undefined ? { institution: dto.institution } : {}),
          ...(dto.fieldOfStudy !== undefined ? { fieldOfStudy: dto.fieldOfStudy } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...years,
          ...(needsReverification
            ? {
                verificationStatus:
                  current._count.documents > 0
                    ? VerificationStatus.PENDING
                    : VerificationStatus.UNVERIFIED,
                verifiedAt: null,
              }
            : {}),
        },
        select: qualificationSelect,
      });
      return this.toDto(row);
    });
  }

  async remove(tutorId: bigint, qualificationId: bigint): Promise<void> {
    const fileIds = await this.prisma.$transaction(async (tx) => {
      const row = await tx.tutorQualification.delete({
        where: { id: qualificationId },
        select: { sortOrder: true, documents: { select: { fileId: true } } },
      });
      await closeGap(tx, 'qualifications', tutorId, row.sortOrder);
      return row.documents.map((document) => document.fileId);
    });
    await this.images.removeFiles(fileIds);
  }

  async reorder(tutorId: bigint, dto: ReorderDto): Promise<QualificationDto[]> {
    await this.prisma.$transaction((tx) => reorder(tx, 'qualifications', tutorId, dto));
    return this.list(tutorId);
  }

  /**
   * T-QUA-06: adds a PDF or photo of the certificate. An unverified or
   * rejected qualification becomes PENDING (waiting for the team).
   */
  async addDocument(
    tutorId: bigint,
    qualificationId: bigint,
    file: Express.Multer.File | undefined,
  ): Promise<QualificationDto> {
    const count = await this.prisma.qualificationDocument.count({ where: { qualificationId } });
    if (count >= MAX_DOCUMENTS) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        `A qualification can have at most ${MAX_DOCUMENTS} documents. Remove one first.`,
      );
    }
    const stored = await this.documents.store(tutorId, 'qualifications', file, {
      allowImages: true,
    });
    return this.images.commitStoredFile(tutorId, stored, async (tx, fileId) => {
      await tx.qualificationDocument.create({ data: { qualificationId, fileId } });
      await tx.tutorQualification.updateMany({
        where: {
          id: qualificationId,
          verificationStatus: { in: [VerificationStatus.UNVERIFIED, VerificationStatus.REJECTED] },
        },
        data: { verificationStatus: VerificationStatus.PENDING },
      });
      return { value: await this.load(tx, qualificationId), replacedFileId: null };
    });
  }

  async removeDocument(qualificationId: bigint, documentId: bigint): Promise<QualificationDto> {
    const document = await this.prisma.qualificationDocument.findFirst({
      where: { id: documentId, qualificationId },
      select: { fileId: true },
    });
    if (!document) throw AppException.notFound('We could not find that document.');
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.qualificationDocument.delete({ where: { id: documentId } });
      // Nothing left to check: a pending request goes back to unverified.
      const remaining = await tx.qualificationDocument.count({ where: { qualificationId } });
      if (remaining === 0) {
        await tx.tutorQualification.updateMany({
          where: { id: qualificationId, verificationStatus: VerificationStatus.PENDING },
          data: { verificationStatus: VerificationStatus.UNVERIFIED },
        });
      }
      return this.load(tx, qualificationId);
    });
    await this.images.removeFiles([document.fileId]);
    return result;
  }

  // Achievements (T-QUA-09)

  async listAchievements(tutorId: bigint): Promise<TutorAchievementDto[]> {
    const rows = await this.prisma.tutorAchievement.findMany({
      where: { tutorId },
      orderBy: { sortOrder: 'asc' },
    });
    return toDtos(
      TutorAchievementDto,
      rows.map((row) => ({ ...row, position: row.sortOrder })),
    );
  }

  async createAchievement(tutorId: bigint, dto: SaveAchievementDto): Promise<TutorAchievementDto> {
    assertNoProblems(achievementYearProblems(dto.achievedYear ?? null, currentYear()));
    const row = await this.prisma.$transaction(async (tx) =>
      tx.tutorAchievement.create({
        data: {
          tutorId,
          title: dto.title,
          description: dto.description ?? null,
          achievedYear: dto.achievedYear ?? null,
          sortOrder: await nextPosition(tx, 'achievements', tutorId),
        },
      }),
    );
    return toDto(TutorAchievementDto, { ...row, position: row.sortOrder });
  }

  async updateAchievement(
    achievementId: bigint,
    dto: UpdateAchievementDto,
  ): Promise<TutorAchievementDto> {
    if (dto.achievedYear !== undefined) {
      assertNoProblems(achievementYearProblems(dto.achievedYear, currentYear()));
    }
    const row = await this.prisma.tutorAchievement.update({
      where: { id: achievementId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.achievedYear !== undefined ? { achievedYear: dto.achievedYear } : {}),
      },
    });
    return toDto(TutorAchievementDto, { ...row, position: row.sortOrder });
  }

  async removeAchievement(tutorId: bigint, achievementId: bigint): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.tutorAchievement.delete({
        where: { id: achievementId },
        select: { sortOrder: true },
      });
      await closeGap(tx, 'achievements', tutorId, row.sortOrder);
    });
  }

  async reorderAchievements(tutorId: bigint, dto: ReorderDto): Promise<TutorAchievementDto[]> {
    await this.prisma.$transaction((tx) => reorder(tx, 'achievements', tutorId, dto));
    return this.listAchievements(tutorId);
  }

  private async load(db: PrismaTx, qualificationId: bigint): Promise<QualificationDto> {
    const row = await db.tutorQualification.findUniqueOrThrow({
      where: { id: qualificationId },
      select: qualificationSelect,
    });
    return this.toDto(row);
  }

  private async toDto(row: QualificationRow): Promise<QualificationDto> {
    const { sortOrder, documents, ...rest } = row;
    return toDto(QualificationDto, {
      ...rest,
      position: sortOrder,
      documents: await Promise.all(
        documents.map(async (document) => ({
          id: document.id,
          fileName: document.file.originalFilename,
          mimeType: document.file.mimeType,
          sizeBytes: Number(document.file.sizeBytes),
          uploadedAt: document.uploadedAt,
          downloadUrl: await this.mediaUrls.downloadUrl(document.file),
        })),
      ),
    });
  }
}
