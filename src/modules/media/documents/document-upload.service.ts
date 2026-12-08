import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import type { AppConfig } from '../../../config/app-config';
import type { AppConfigService } from '../../../config/config.module';
import {
  safeOriginalFilename,
  sniffImageType,
  type StoredFile,
} from '../images/image-upload.service';
import { StorageService } from '../storage/storage.service';

/** Form field name for every document upload endpoint. */
export const DOCUMENT_FIELD = 'file';

/** Storage folders for documents. */
export type DocumentFolder = 'attachments' | 'course-documents' | 'qualifications';

const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');

/** Document type from the file's magic bytes (PDF, or an image when allowed). */
export function sniffDocumentType(
  buffer: Buffer,
  allowImages: boolean,
): { mimeType: string; extension: string } | null {
  if (buffer.length > PDF_MAGIC.length && buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    return { mimeType: 'application/pdf', extension: 'pdf' };
  }
  return allowImages ? sniffImageType(buffer) : null;
}

/** Multer for document endpoints: in memory, one file, UPLOAD_MAX_DOCUMENT_MB (413 above). */
export const DocumentUploadMulterModule = MulterModule.registerAsync({
  inject: [ConfigService],
  useFactory: (config: AppConfigService) => ({
    // Browsers send UTF-8 file names (Sinhala, Tamil); Multer assumes latin1.
    defParamCharset: 'utf8',
    limits: {
      fileSize: config.get('uploads', { infer: true }).maxDocumentBytes,
      files: 1,
      fields: 10,
    },
  }),
});

/**
 * PDF uploads through the API: lesson attachments (T-VID-07), the series
 * question document (T-VID-08) and qualification evidence (T-QUA-06, which
 * also accepts a photo of the certificate). Validated by content, stored
 * under a random key; record it with ImageUploadService.createRecord.
 */
@Injectable()
export class DocumentUploadService {
  private readonly uploads: AppConfig['uploads'];

  constructor(
    private readonly storage: StorageService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.uploads = config.get('uploads', { infer: true });
  }

  async store(
    ownerId: bigint,
    folder: DocumentFolder,
    file: Express.Multer.File | undefined,
    options: { allowImages?: boolean } = {},
  ): Promise<StoredFile> {
    if (!file || file.size === 0) {
      throw AppException.badRequest(ErrorCode.UPLOAD_INVALID, 'Choose a file to upload.', {
        field: DOCUMENT_FIELD,
      });
    }
    if (file.size > this.uploads.maxDocumentBytes) {
      throw AppException.badRequest(
        ErrorCode.PAYLOAD_TOO_LARGE,
        `The file is too large. The limit is ${Math.floor(this.uploads.maxDocumentBytes / 1_048_576)} MB.`,
      );
    }
    const allowImages = options.allowImages ?? false;
    const type = sniffDocumentType(file.buffer, allowImages);
    const allowed = [
      ...this.uploads.allowedDocumentTypes,
      ...(allowImages ? this.uploads.allowedImageTypes : []),
    ];
    if (!type || !allowed.includes(type.mimeType)) {
      throw new AppException(
        415,
        ErrorCode.UNSUPPORTED_MEDIA_TYPE,
        allowImages ? 'Upload a PDF or a JPG, PNG or WEBP image.' : 'Upload a PDF file.',
      );
    }
    const storageKey = `documents/${folder}/${ownerId.toString()}/${randomUUID()}.${type.extension}`;
    await this.storage.putObject(storageKey, file.buffer, type.mimeType);
    return {
      storageKey,
      mimeType: type.mimeType,
      sizeBytes: file.size,
      originalFilename: safeOriginalFilename(file.originalname),
    };
  }
}
