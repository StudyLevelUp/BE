import {
  StorageService,
  type UploadedPart,
} from '../../../src/modules/media/storage/storage.service';

const PART_URL = /^https:\/\/storage\.e2e\.test\/parts\/([^/]+)\/(\d+)$/;

interface PendingUpload {
  key: string;
  parts: Map<number, Buffer>;
}

/**
 * StorageService for the e2e tests: objects live in memory, so no MinIO or
 * S3 is needed. Presigned part URLs point nowhere; a test "uploads" a part by
 * handing the URL and bytes to {@link receivePart}, as the browser would PUT them.
 */
export class InMemoryStorageService extends StorageService {
  readonly objects = new Map<string, Buffer>();
  private readonly uploads = new Map<string, PendingUpload>();
  private sequence = 0;

  putObject(key: string, body: Buffer): Promise<void> {
    this.objects.set(key, Buffer.from(body));
    return Promise.resolve();
  }

  presignGet(key: string): Promise<string> {
    return Promise.resolve(`https://storage.e2e.test/objects/${encodeURIComponent(key)}`);
  }

  getObjectText(key: string, maxBytes: number): Promise<string | null> {
    const body = this.objects.get(key);
    if (!body) return Promise.resolve(null);
    if (body.length > maxBytes) return Promise.reject(new Error(`${key} is too large`));
    return Promise.resolve(body.toString('utf8'));
  }

  deleteObjects(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.objects.delete(key);
    return Promise.resolve();
  }

  deletePrefix(prefix: string): Promise<void> {
    for (const key of [...this.objects.keys()]) {
      if (key.startsWith(prefix)) this.objects.delete(key);
    }
    return Promise.resolve();
  }

  objectSize(key: string): Promise<number | null> {
    return Promise.resolve(this.objects.get(key)?.length ?? null);
  }

  createMultipartUpload(key: string): Promise<string> {
    this.sequence += 1;
    const uploadId = `upload-${this.sequence}`;
    this.uploads.set(uploadId, { key, parts: new Map() });
    return Promise.resolve(uploadId);
  }

  presignUploadPart(_key: string, uploadId: string, partNumber: number): Promise<string> {
    return Promise.resolve(`https://storage.e2e.test/parts/${uploadId}/${partNumber}`);
  }

  /** What the client's PUT to a presigned part URL would do. */
  receivePart(url: string, body: Buffer): void {
    const match = PART_URL.exec(url);
    const upload = match ? this.uploads.get(match[1] ?? '') : undefined;
    if (!match || !upload) throw new Error(`Unknown part URL ${url}`);
    upload.parts.set(Number(match[2]), body);
  }

  listUploadedParts(_key: string, uploadId: string): Promise<UploadedPart[]> {
    const upload = this.uploads.get(uploadId);
    const parts = [...(upload?.parts.entries() ?? [])]
      .sort(([a], [b]) => a - b)
      .map(([partNumber, body]) => ({
        partNumber,
        etag: `"etag-${partNumber}"`,
        sizeBytes: body.length,
      }));
    return Promise.resolve(parts);
  }

  completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: readonly { partNumber: number; etag: string }[],
  ): Promise<void> {
    const upload = this.uploads.get(uploadId);
    if (!upload) return Promise.reject(new Error('NoSuchUpload'));
    const bodies = parts.map((part) => upload.parts.get(part.partNumber) ?? Buffer.alloc(0));
    this.objects.set(key, Buffer.concat(bodies));
    this.uploads.delete(uploadId);
    return Promise.resolve();
  }

  abortMultipartUpload(_key: string, uploadId: string): Promise<void> {
    this.uploads.delete(uploadId);
    return Promise.resolve();
  }
}
