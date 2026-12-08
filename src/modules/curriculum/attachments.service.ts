import { posix } from 'node:path';
import { Injectable } from '@nestjs/common';
import type { ReorderDto } from '../../common/dto/reorder.dto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { AttachmentKind } from '../../generated/prisma/enums';
import { closeGap, nextPosition, reorder } from '../../prisma/ordered-lists';
import { PrismaService } from '../../prisma/prisma.service';
import { DocumentUploadService } from '../media/documents/document-upload.service';
import { ImageUploadService } from '../media/images/image-upload.service';
import { CurriculumService } from './curriculum.service';
import type {
  CreateAttachmentDto,
  TutorLessonDto,
  UpdateAttachmentDto,
} from './dto/curriculum.dto';

/** At most this many attachments per lesson. */
const MAX_ATTACHMENTS = 20;

/** Display name from a file name: without the extension, at most 200 characters. */
function defaultDisplayName(fileName: string): string {
  const base = posix.basename(fileName, posix.extname(fileName)).trim();
  return (base || 'Document').slice(0, 200);
}

/**
 * Lesson attachments (T-VID-07): PDFs only, downloaded through short-lived
 * links under their display name. Each change returns the whole lesson.
 */
@Injectable()
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: DocumentUploadService,
    private readonly images: ImageUploadService,
    private readonly curriculum: CurriculumService,
  ) {}

  async add(
    lessonId: bigint,
    tutorId: bigint,
    dto: CreateAttachmentDto,
    file: Express.Multer.File | undefined,
  ): Promise<TutorLessonDto> {
    const count = await this.prisma.lessonAttachment.count({ where: { lessonId } });
    if (count >= MAX_ATTACHMENTS) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        `A lesson can have at most ${MAX_ATTACHMENTS} attachments.`,
      );
    }
    const stored = await this.documents.store(tutorId, 'attachments', file);
    return this.images.commitStoredFile(tutorId, stored, async (tx, fileId) => {
      await tx.lessonAttachment.create({
        data: {
          lessonId,
          fileId,
          displayName: dto.displayName ?? defaultDisplayName(stored.originalFilename),
          kind: dto.kind ?? AttachmentKind.NOTES,
          position: await nextPosition(tx, 'lessonAttachments', lessonId),
        },
      });
      return { value: await this.curriculum.lesson(lessonId, tx), replacedFileId: null };
    });
  }

  /** Rename or change the kind. */
  async update(attachmentId: bigint, dto: UpdateAttachmentDto): Promise<TutorLessonDto> {
    const attachment = await this.prisma.lessonAttachment.update({
      where: { id: attachmentId },
      data: {
        ...(dto.displayName !== undefined ? { displayName: dto.displayName } : {}),
        ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
      },
      select: { lessonId: true },
    });
    return this.curriculum.lesson(attachment.lessonId);
  }

  /** Replace the file, keeping name, kind and position. */
  async replaceFile(
    attachmentId: bigint,
    tutorId: bigint,
    file: Express.Multer.File | undefined,
  ): Promise<TutorLessonDto> {
    const stored = await this.documents.store(tutorId, 'attachments', file);
    return this.images.commitStoredFile(tutorId, stored, async (tx, fileId) => {
      const current = await tx.lessonAttachment.findUniqueOrThrow({
        where: { id: attachmentId },
        select: { lessonId: true, fileId: true },
      });
      await tx.lessonAttachment.update({ where: { id: attachmentId }, data: { fileId } });
      return {
        value: await this.curriculum.lesson(current.lessonId, tx),
        replacedFileId: current.fileId,
      };
    });
  }

  async remove(attachmentId: bigint): Promise<TutorLessonDto> {
    const { lesson, fileId } = await this.prisma.$transaction(async (tx) => {
      const attachment = await tx.lessonAttachment.delete({
        where: { id: attachmentId },
        select: { lessonId: true, position: true, fileId: true },
      });
      await closeGap(tx, 'lessonAttachments', attachment.lessonId, attachment.position);
      return {
        lesson: await this.curriculum.lesson(attachment.lessonId, tx),
        fileId: attachment.fileId,
      };
    });
    await this.images.removeFiles([fileId]);
    return lesson;
  }

  async reorder(lessonId: bigint, dto: ReorderDto): Promise<TutorLessonDto> {
    return this.prisma.$transaction(async (tx) => {
      await reorder(tx, 'lessonAttachments', lessonId, dto);
      return this.curriculum.lesson(lessonId, tx);
    });
  }
}
