/**
 * Object storage abstraction (AWS S3, Tigris, Cloudflare R2, MinIO). Services depend
 * on this token, never on the AWS SDK, so the implementation can be swapped
 * (or faked in tests).
 */
export abstract class StorageService {
  /** Uploads a small object (images, PDFs) from memory. */
  abstract putObject(key: string, body: Buffer, contentType: string): Promise<void>;

  /**
   * Signed GET URL. `downloadName` forces a download with that file name;
   * `signedAt` starts the lifetime at that moment instead of now.
   */
  abstract presignGet(
    key: string,
    ttlSeconds: number,
    options?: { downloadName?: string; signedAt?: Date },
  ): Promise<string>;

  /**
   * Reads a small text object (HLS playlists). Returns null when the key does
   * not exist; throws when the object is larger than `maxBytes`.
   */
  abstract getObjectText(key: string, maxBytes: number): Promise<string | null>;

  /** Best-effort bulk delete; missing keys are ignored. */
  abstract deleteObjects(keys: readonly string[]): Promise<void>;

  /** Deletes every object under `prefix` (e.g. an HLS output folder). */
  abstract deletePrefix(prefix: string): Promise<void>;

  /** Size of an object in bytes, or null when it does not exist. */
  abstract objectSize(key: string): Promise<number | null>;

  // Multipart uploads straight from the client (T-VID-01..03).

  /** Starts a multipart upload and returns the storage upload id. */
  abstract createMultipartUpload(key: string, contentType: string): Promise<string>;

  /** Signed PUT URL for one part (1-based part number). */
  abstract presignUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    ttlSeconds: number,
  ): Promise<string>;

  /** Parts already uploaded, so a paused or interrupted upload can resume. */
  abstract listUploadedParts(key: string, uploadId: string): Promise<UploadedPart[]>;

  abstract completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: readonly { partNumber: number; etag: string }[],
  ): Promise<void>;

  /** Discards the uploaded parts. Unknown uploads are ignored. */
  abstract abortMultipartUpload(key: string, uploadId: string): Promise<void>;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
  sizeBytes: number;
}
