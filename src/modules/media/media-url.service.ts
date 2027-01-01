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

const DAY_MS = 24 * 60 * 60 * 1000;
/** The longest lifetime S3 accepts for a signed URL: 7 days. */
const PUBLIC_IMAGE_TTL_SECONDS = (7 * DAY_MS) / 1000;

/**
 * Signed URLs for files in the private bucket (spec §5.2). They are short-lived
 * (SIGNED_URL_TTL_FILE_SECONDS, 5 minutes by default), except for the pictures
 * everyone may see: see publicImageUrl.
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
   * Inline URL of a picture on a public page (course picture, tutor photo,
   * quote). Signed from the start of the day (UTC) for 7 days, so it is the
   * same all day: browsers keep the picture, and a ready-made page that shows
   * it stays good for at least 6 days. Never use it for anything a student has
   * to enrol or pay for.
   */
  async publicImageUrl(file: StoredFileRef | null | undefined): Promise<string | null> {
    if (!file) return null;
    const signedAt = new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS);
    return this.storage.presignGet(file.storageKey, PUBLIC_IMAGE_TTL_SECONDS, { signedAt });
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
