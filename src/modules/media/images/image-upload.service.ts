import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import type { AppConfig } from '../../../config/app-config';
import type { AppConfigService } from '../../../config/config.module';
import type { PrismaTx } from '../../../prisma/prisma.client';
import { PrismaService } from '../../../prisma/prisma.service';
import { MediaFilesService } from '../media-files.service';
import { StorageService } from '../storage/storage.service';
import { OPTIMIZED_IMAGE, optimizeImage } from './image-optimizer';

/** Form field name for every single-image upload endpoint. */
export const IMAGE_FIELD = 'file';

/** Storage folders for images, one per owner kind. */
export type ImageFolder = 'students' | 'tutors' | 'courses' | 'quizzes' | 'past-papers';

/** A file validated and uploaded, not yet recorded in `media_files`. */
export type StoredFile = StoredImage;

const IMAGE_SIGNATURES: readonly {
  mimeType: string;
  extension: string;
  test: (b: Buffer) => boolean;
}[] = [
  {
    mimeType: 'image/jpeg',
    extension: 'jpg',
    test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    mimeType: 'image/png',
    extension: 'png',
    test: (b) =>
      b.length > 8 &&
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  {
    mimeType: 'image/webp',
    extension: 'webp',
    test: (b) =>
      b.length > 12 &&
      b.subarray(0, 4).toString('latin1') === 'RIFF' &&
      b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
];

/** Image type from the file's magic bytes, ignoring the client's claimed MIME type. */
export function sniffImageType(buffer: Buffer): { mimeType: string; extension: string } | null {
  const match = IMAGE_SIGNATURES.find((signature) => signature.test(buffer));
  return match ? { mimeType: match.mimeType, extension: match.extension } : null;
}

/** Base name only, no control characters, at most 255 characters. */
export function safeOriginalFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (cleaned || 'image').slice(0, 255);
}

export interface StoredImage {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  originalFilename: string;
}

/**
 * Multer for single-image endpoints: in memory (images are small),
 * one file, size capped at UPLOAD_MAX_IMAGE_MB (413 above it).
 */
export const ImageUploadMulterModule = MulterModule.registerAsync({
  inject: [ConfigService],
  useFactory: (config: AppConfigService) => ({
    // No `dest`/`storage`: Multer keeps the file in memory (`file.buffer`).
    // Browsers send UTF-8 file names (Sinhala, Tamil); Multer assumes latin1.
    defParamCharset: 'utf8',
    limits: { fileSize: config.get('uploads', { infer: true }).maxImageBytes, files: 1, fields: 5 },
  }),
});

/**
 * Small image uploads through the API (profile photos, thumbnails, question
 * images): validated by content, made small (see optimizeImage), stored
 * under a random key, recorded in `media_files`. Videos never pass through
 * here (direct multipart uploads).
 */
@Injectable()
export class ImageUploadService {
  private readonly logger = new Logger(ImageUploadService.name);
  private readonly uploads: AppConfig['uploads'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: MediaFilesService,
    private readonly storage: StorageService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.uploads = config.get('uploads', { infer: true });
  }

  /** Validates and uploads the image; the caller records it with {@link createRecord}. */
  async store(
    ownerId: bigint,
    folder: ImageFolder,
    file: Express.Multer.File | undefined,
  ): Promise<StoredImage> {
    if (!file || file.size === 0) {
      throw AppException.badRequest(ErrorCode.UPLOAD_INVALID, 'Choose an image to upload.', {
        field: IMAGE_FIELD,
      });
    }
    if (file.size > this.uploads.maxImageBytes) {
      throw AppException.badRequest(
        ErrorCode.PAYLOAD_TOO_LARGE,
        `The image is too large. The limit is ${Math.floor(this.uploads.maxImageBytes / 1_048_576)} MB.`,
      );
    }
    const type = sniffImageType(file.buffer);
    if (!type || !this.uploads.allowedImageTypes.includes(type.mimeType)) {
      throw new AppException(
        415,
        ErrorCode.UNSUPPORTED_MEDIA_TYPE,
        `Upload a ${this.uploads.allowedImageTypes.map((t) => t.replace('image/', '').toUpperCase()).join(', ')} image.`,
      );
    }
    const body = await optimizeImage(file.buffer, folder).catch((error: unknown) => {
      this.logger.warn({ err: error }, 'Could not read an uploaded image');
      throw AppException.badRequest(
        ErrorCode.UPLOAD_INVALID,
        'This image cannot be read. Choose another one.',
        { field: IMAGE_FIELD },
      );
    });
    const storageKey = `images/${folder}/${ownerId.toString()}/${randomUUID()}.${OPTIMIZED_IMAGE.extension}`;
    await this.storage.putObject(storageKey, body, OPTIMIZED_IMAGE.mimeType);
    return {
      storageKey,
      mimeType: OPTIMIZED_IMAGE.mimeType,
      sizeBytes: body.length,
      originalFilename: safeOriginalFilename(file.originalname),
    };
  }

  /** The `media_files` row for a stored image. */
  async createRecord(db: PrismaTx, uploaderId: bigint, image: StoredImage): Promise<bigint> {
    const row = await db.mediaFile.create({
      data: {
        uploadedById: uploaderId,
        storageKey: image.storageKey,
        originalFilename: image.originalFilename,
        mimeType: image.mimeType,
        sizeBytes: BigInt(image.sizeBytes),
      },
      select: { id: true },
    });
    return row.id;
  }

  /** Removes an object whose database write failed. Never throws. */
  async discard(image: StoredImage): Promise<void> {
    await this.storage.deleteObjects([image.storageKey]).catch((error: unknown) => {
      this.logger.warn({ err: error }, 'Could not delete an orphaned upload');
    });
  }

  /**
   * Records an uploaded file and links it in one transaction. `link` returns
   * the value plus the id of a file it replaced (or null). If the transaction
   * fails the stored object is deleted; on success the replaced file is
   * deleted once nothing uses it.
   */
  async commitStoredFile<T>(
    uploaderId: bigint,
    stored: StoredFile,
    link: (tx: PrismaTx, fileId: bigint) => Promise<{ value: T; replacedFileId: bigint | null }>,
  ): Promise<T> {
    let outcome: { value: T; replacedFileId: bigint | null };
    try {
      outcome = await this.prisma.$transaction(async (tx) =>
        link(tx, await this.createRecord(tx, uploaderId, stored)),
      );
    } catch (error) {
      await this.discard(stored);
      throw error;
    }
    if (outcome.replacedFileId !== null) await this.removeFiles([outcome.replacedFileId]);
    return outcome.value;
  }

  /**
   * Deletes replaced files that nothing else uses (see MediaFilesService).
   * Never throws; call it after the transaction commits.
   */
  async removeFiles(fileIds: readonly bigint[]): Promise<void> {
    await this.files.removeUnreferenced(fileIds);
  }
}
