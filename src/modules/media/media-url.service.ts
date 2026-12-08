import { posix } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfigService } from '../../config/config.module';
import { StorageService } from './storage/storage.service';

export interface StoredFileRef {
  storageKey: string;
}

export interface DownloadableFileRef extends StoredFileRef {
  originalFilename: string;
}

/**
 * Short-lived signed URLs for files in the private bucket (spec §5.2).
 * Images and attachments use SIGNED_URL_TTL_FILE_SECONDS (5 minutes by default).
 */
@Injectable()
export class MediaUrlService {
  private readonly fileTtlSeconds: number;

  constructor(
    private readonly storage: StorageService,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.fileTtlSeconds = config.get('storage', { infer: true }).fileUrlTtlSeconds;
  }

  /** Inline URL (images); null when there is no file. */
  async viewUrl(file: StoredFileRef | null | undefined): Promise<string | null> {
    return file ? this.storage.presignGet(file.storageKey, this.fileTtlSeconds) : null;
  }

  /**
   * Download URL that saves as `displayName` plus the original extension
   * (attachments renamed by the tutor keep their file type).
   */
  async downloadUrl(file: DownloadableFileRef, displayName?: string): Promise<string> {
    return this.storage.presignGet(file.storageKey, this.fileTtlSeconds, {
      downloadName: downloadFileName(file.originalFilename, displayName),
    });
  }
}

/** `displayName` + extension of `originalFilename`, unless it already has one. */
export function downloadFileName(originalFilename: string, displayName?: string): string {
  if (!displayName) return originalFilename;
  const extension = posix.extname(originalFilename);
  return extension && !displayName.toLowerCase().endsWith(extension.toLowerCase())
    ? `${displayName}${extension}`
    : displayName;
}
