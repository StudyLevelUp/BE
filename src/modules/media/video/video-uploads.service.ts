import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { toDto } from '../../../common/serialization/serialization';
import type { AppConfig } from '../../../config/app-config';
import type { AppConfigService } from '../../../config/config.module';
import { UploadStatus, VideoStatus } from '../../../generated/prisma/enums';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  type CompleteVideoUploadDto,
  DirectVideoUploadDto,
  type InitiateVideoUploadDto,
  PartUrlsDto,
  type PartUrlsRequestDto,
  UploadSessionDto,
  VideoUploadOptionsDto,
  type VideoStatusDto,
} from '../dto/video.dto';
import { safeOriginalFilename } from '../images/image-upload.service';
import { MediaFilesService, videoStoragePrefix } from '../media-files.service';
import { StorageService, type UploadedPart } from '../storage/storage.service';
import { MuxClient, muxJobId } from './mux/mux.client';
import { MuxStatusPoller } from './mux/mux-status.poller';
import { VideoLibraryService } from './video-library.service';
import { VideoProcessingProvider } from './video-processing.provider';
import { VideoStatusService } from './video-status.service';

const MB = 1_048_576;
/** S3 limits: at most 10,000 parts of at least 5 MB (except the last). */
const MAX_PARTS = 10_000;
const MIN_PART_BYTES = 5 * MB;
/** Lifetime of a presigned part URL. */
const PART_URL_TTL_SECONDS = 3600;
/** Mux keeps a direct upload open for at most 7 days. */
const MAX_DIRECT_UPLOAD_SECONDS = 7 * 86_400;

const EXTENSIONS: Readonly<Record<string, string>> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'video/webm': 'webm',
};

/** Part size for a file: the configured size, raised until the file fits in 10,000 parts. */
export function choosePartSize(sizeBytes: number, configuredPartBytes: number): number {
  const minimum = Math.max(configuredPartBytes, MIN_PART_BYTES);
  const needed = Math.ceil(sizeBytes / MAX_PARTS);
  return needed <= minimum ? minimum : Math.ceil(needed / MB) * MB;
}

/**
 * Resumable direct-to-storage video uploads (T-VID-01..03): the browser PUTs
 * parts straight to S3 with presigned URLs; the API only tracks the session.
 * Initiate creates the video (UPLOADING); complete assembles the parts,
 * records the source file and hands the video to the VideoProcessingProvider
 * (PROCESSING, then READY or FAILED). Pausing is simply not requesting more
 * part URLs; `GET` lists the parts already received so the client resumes.
 */
@Injectable()
export class VideoUploadsService {
  private readonly logger = new Logger(VideoUploadsService.name);
  private readonly uploads: AppConfig['uploads'];
  private readonly tutorAppUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly files: MediaFilesService,
    private readonly provider: VideoProcessingProvider,
    private readonly status: VideoStatusService,
    private readonly library: VideoLibraryService,
    private readonly mux: MuxClient,
    private readonly muxStatus: MuxStatusPoller,
    @Inject(ConfigService) config: AppConfigService,
  ) {
    this.uploads = config.get('uploads', { infer: true });
    this.tutorAppUrl = config.get('apps', { infer: true }).tutorAppUrl;
  }

  /** Which upload the tutor app should use, with the limits it checks before starting. */
  options(): VideoUploadOptionsDto {
    return toDto(VideoUploadOptionsDto, {
      method: this.mux.directUpload ? 'mux' : 'storage',
      maxSizeBytes: this.uploads.maxVideoBytes,
      allowedTypes: this.uploads.allowedVideoTypes,
    });
  }

  /**
   * Direct upload to Mux (MUX_DIRECT_UPLOAD): creates the video (UPLOADING)
   * and a one-time Mux upload link that only the tutor app's origin may use.
   * The browser sends the file straight to Mux; MuxStatusPoller then moves
   * the video to PROCESSING and READY. Nothing is stored in our storage.
   */
  async initiateDirect(userId: bigint, dto: InitiateVideoUploadDto): Promise<DirectVideoUploadDto> {
    if (!this.mux.directUpload) {
      throw AppException.conflict(
        ErrorCode.DIRECT_UPLOAD_DISABLED,
        'Direct upload is turned off. Use the standard upload.',
      );
    }
    const mimeType = this.checkFile(dto);
    const timeoutSeconds = Math.min(this.uploads.sessionTtlHours * 3600, MAX_DIRECT_UPLOAD_SECONDS);
    // The tutor's file name and size are kept; the file itself only goes to Mux.
    const video = await this.prisma.$transaction(async (tx) => {
      const sourceFile = await tx.mediaFile.create({
        data: {
          uploadedById: userId,
          storageKey: `videos/direct/${randomUUID()}`,
          originalFilename: safeOriginalFilename(dto.fileName),
          mimeType,
          sizeBytes: BigInt(dto.sizeBytes),
        },
        select: { id: true },
      });
      return tx.video.create({
        data: {
          uploadedById: userId,
          status: VideoStatus.UPLOADING,
          durationSeconds: dto.durationSeconds ?? null,
          sourceFileId: sourceFile.id,
        },
        select: { id: true },
      });
    });
    try {
      const upload = await this.mux.createUpload(
        this.tutorAppUrl,
        timeoutSeconds,
        `video:${video.id.toString()}`,
      );
      await this.prisma.video.update({
        where: { id: video.id },
        data: { providerJobId: muxJobId.upload(upload.id) },
      });
      return toDto(DirectVideoUploadDto, {
        videoId: video.id,
        uploadUrl: upload.url,
        expiresAt: new Date(Date.now() + timeoutSeconds * 1000),
      });
    } catch (error: unknown) {
      this.logger.error({ err: error }, 'Could not open a Mux direct upload');
      await this.files.removeVideos([video.id]);
      throw new AppException(
        503,
        ErrorCode.SERVICE_UNAVAILABLE,
        'The video service is not available right now. Please try again in a few minutes.',
      );
    }
  }

  /**
   * Called by the tutor app once the browser has sent the whole file to Mux:
   * asks Mux at once instead of waiting for the next status check. Safe to
   * repeat. The answer is the video status: UPLOADING while Mux is still
   * receiving the file (call again shortly), then PROCESSING or READY.
   */
  async completeDirect(videoId: bigint): Promise<VideoStatusDto> {
    const video = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: { status: true, providerJobId: true },
    });
    if (video?.status === VideoStatus.UPLOADING) {
      if (muxJobId.parse(video.providerJobId)?.kind !== 'upload') {
        throw AppException.conflict(
          ErrorCode.UPLOAD_INVALID,
          'This video is not a direct upload. Use the standard upload.',
        );
      }
      const state = await this.muxStatus.syncUpload(videoId, video.providerJobId);
      if (state === 'dropped') {
        throw AppException.conflict(
          ErrorCode.UPLOAD_INVALID,
          'The upload did not arrive. Upload the video again.',
        );
      }
    }
    return this.library.status(videoId);
  }

  /**
   * Cancels a direct upload that Mux has not received yet: the Mux upload is
   * cancelled and the video deleted. Once Mux has the file it is a normal
   * video; delete it from the video library instead.
   */
  async abortDirect(videoId: bigint): Promise<void> {
    const video = await this.prisma.video.findUnique({
      where: { id: videoId },
      select: { status: true, providerJobId: true },
    });
    if (
      video?.status !== VideoStatus.UPLOADING ||
      muxJobId.parse(video.providerJobId)?.kind !== 'upload'
    ) {
      throw AppException.conflict(
        ErrorCode.UPLOAD_SESSION_CLOSED,
        'This upload has already finished or been cancelled.',
      );
    }
    await this.files.removeVideos([videoId]);
  }

  /** Checks type and size against the upload limits; returns the normalised MIME type. */
  private checkFile(dto: InitiateVideoUploadDto): string {
    const mimeType = dto.mimeType.toLowerCase();
    if (!this.uploads.allowedVideoTypes.includes(mimeType)) {
      throw new AppException(
        415,
        ErrorCode.UNSUPPORTED_MEDIA_TYPE,
        'Upload an MP4, MOV, MKV or WEBM video.',
      );
    }
    if (dto.sizeBytes > this.uploads.maxVideoBytes) {
      throw AppException.badRequest(
        ErrorCode.PAYLOAD_TOO_LARGE,
        `The video is too large. The limit is ${Math.floor(this.uploads.maxVideoBytes / MB)} MB.`,
      );
    }
    return mimeType;
  }

  async initiate(userId: bigint, dto: InitiateVideoUploadDto): Promise<UploadSessionDto> {
    const mimeType = this.checkFile(dto);
    const partSizeBytes = choosePartSize(dto.sizeBytes, this.uploads.partSizeBytes);
    const fileName = safeOriginalFilename(dto.fileName);
    const extension =
      EXTENSIONS[mimeType] ?? (posix.extname(fileName).slice(1).toLowerCase() || 'bin');

    const video = await this.prisma.video.create({
      // The browser-measured duration is a provisional value: the provider
      // replaces it with the real one when the video becomes READY.
      data: {
        uploadedById: userId,
        status: VideoStatus.UPLOADING,
        durationSeconds: dto.durationSeconds ?? null,
      },
      select: { id: true },
    });
    const storageKey = `${videoStoragePrefix(video.id)}source/${randomUUID()}.${extension}`;
    let s3UploadId: string;
    try {
      s3UploadId = await this.storage.createMultipartUpload(storageKey, mimeType);
    } catch (error) {
      await this.prisma.video.delete({ where: { id: video.id } });
      throw error;
    }
    const session = await this.prisma.uploadSession.create({
      data: {
        userId,
        videoId: video.id,
        storageKey,
        s3UploadId,
        originalFilename: fileName,
        mimeType,
        sizeBytes: BigInt(dto.sizeBytes),
        partSizeBytes,
        expiresAt: new Date(Date.now() + this.uploads.sessionTtlHours * 3_600_000),
      },
      select: { id: true },
    });
    return this.get(session.id);
  }

  /** Session state and the parts received so far (resume after pause or failure). */
  async get(uploadId: string): Promise<UploadSessionDto> {
    const session = await this.load(uploadId);
    const uploadedParts =
      session.status === UploadStatus.PENDING
        ? await this.storage.listUploadedParts(session.storageKey, session.s3UploadId)
        : [];
    const sizeBytes = Number(session.sizeBytes);
    return toDto(UploadSessionDto, {
      uploadId: session.id,
      videoId: session.videoId,
      status: session.status,
      fileName: session.originalFilename,
      sizeBytes,
      partSizeBytes: session.partSizeBytes,
      partCount: Math.ceil(sizeBytes / session.partSizeBytes),
      expiresAt: session.expiresAt,
      uploadedParts,
    });
  }

  async partUrls(uploadId: string, dto: PartUrlsRequestDto): Promise<PartUrlsDto> {
    const session = await this.loadPending(uploadId);
    const partCount = Math.ceil(Number(session.sizeBytes) / session.partSizeBytes);
    const invalid = dto.partNumbers.filter((n) => n > partCount);
    if (invalid.length > 0) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        `This upload has ${partCount} parts.`,
        [{ field: 'partNumbers', messages: [`Unknown part(s): ${invalid.join(', ')}`] }],
      );
    }
    const ttl = Math.min(
      PART_URL_TTL_SECONDS,
      Math.max(60, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000)),
    );
    const parts = await Promise.all(
      [...dto.partNumbers]
        .sort((a, b) => a - b)
        .map(async (partNumber) => ({
          partNumber,
          url: await this.storage.presignUploadPart(
            session.storageKey,
            session.s3UploadId,
            partNumber,
            ttl,
          ),
        })),
    );
    return toDto(PartUrlsDto, { expiresAt: new Date(Date.now() + ttl * 1000), parts });
  }

  /**
   * Assembles the parts and starts processing. Repeating it after success
   * returns the video's state, so a client that lost the response can retry.
   */
  async complete(uploadId: string, dto: CompleteVideoUploadDto): Promise<VideoStatusDto> {
    const current = await this.load(uploadId);
    if (current.status === UploadStatus.COMPLETED) return this.library.status(current.videoId);
    const session = await this.loadPending(uploadId);
    const sizeBytes = Number(session.sizeBytes);
    const partCount = Math.ceil(sizeBytes / session.partSizeBytes);

    const received = await this.storage.listUploadedParts(session.storageKey, session.s3UploadId);
    const parts = this.partsToComplete(received, dto, partCount, sizeBytes);
    await this.storage.completeMultipartUpload(session.storageKey, session.s3UploadId, parts);
    const storedSize = await this.storage.objectSize(session.storageKey);
    if (storedSize === null || storedSize > this.uploads.maxVideoBytes) {
      await this.storage.deleteObjects([session.storageKey]);
      await this.markAborted(session.id);
      await this.files.removeVideos([session.videoId]);
      throw AppException.badRequest(
        ErrorCode.UPLOAD_INVALID,
        'The uploaded video could not be stored. Upload it again.',
      );
    }

    // Only one completion wins; a concurrent retry sees COMPLETED.
    const claimed = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.uploadSession.updateMany({
        where: { id: session.id, status: UploadStatus.PENDING },
        data: { status: UploadStatus.COMPLETED, completedAt: new Date() },
      });
      if (updated.count === 0) return false;
      const file = await tx.mediaFile.create({
        data: {
          uploadedById: session.userId,
          storageKey: session.storageKey,
          originalFilename: session.originalFilename,
          mimeType: session.mimeType,
          sizeBytes: BigInt(storedSize),
        },
        select: { id: true },
      });
      await tx.video.update({
        where: { id: session.videoId },
        data: { sourceFileId: file.id, status: VideoStatus.PROCESSING, failureReason: null },
      });
      return true;
    });
    if (claimed) await this.startProcessing(session.videoId, session.storageKey);
    return this.library.status(session.videoId);
  }

  /** Cancels the upload and deletes the (still unattached) video. */
  async abort(uploadId: string): Promise<void> {
    const session = await this.load(uploadId);
    if (session.status !== UploadStatus.PENDING) {
      throw AppException.conflict(
        ErrorCode.UPLOAD_SESSION_CLOSED,
        'This upload has already finished or been cancelled.',
      );
    }
    await this.storage.abortMultipartUpload(session.storageKey, session.s3UploadId);
    await this.markAborted(session.id);
    await this.files.removeVideos([session.videoId]);
  }

  /** Hourly: abandoned uploads release their storage and their unattached video. */
  @Cron(CronExpression.EVERY_HOUR, { name: 'video-upload-cleanup' })
  async cleanupExpired(): Promise<void> {
    const expired = await this.prisma.uploadSession.findMany({
      where: { status: UploadStatus.PENDING, expiresAt: { lt: new Date() } },
      select: { id: true, storageKey: true, s3UploadId: true, videoId: true },
      take: 200,
    });
    for (const session of expired) {
      try {
        await this.storage.abortMultipartUpload(session.storageKey, session.s3UploadId);
        await this.markAborted(session.id);
        await this.files.removeVideos([session.videoId]);
      } catch (error: unknown) {
        this.logger.warn(
          { err: error, uploadId: session.id },
          'Could not clean up an expired upload',
        );
      }
    }
    if (expired.length > 0)
      this.logger.log({ count: expired.length }, 'Expired video uploads cleaned up');
  }

  private async startProcessing(videoId: bigint, sourceKey: string): Promise<void> {
    const video = await this.prisma.video.findUniqueOrThrow({
      where: { id: videoId },
      select: { durationSeconds: true },
    });
    const clientDurationSeconds = video.durationSeconds;
    try {
      const { jobId } = await this.provider.start({
        videoId,
        sourceKey,
        outputPrefix: videoStoragePrefix(videoId),
        clientDurationSeconds,
      });
      if (jobId)
        await this.prisma.video.update({ where: { id: videoId }, data: { providerJobId: jobId } });
    } catch (error: unknown) {
      this.logger.error(
        { err: error, videoId: videoId.toString() },
        'Could not start video processing',
      );
      await this.status.apply(
        { videoId },
        {
          status: 'FAILED',
          failureReason: 'Processing could not be started. Upload the video again.',
        },
      );
    }
  }

  private partsToComplete(
    received: readonly UploadedPart[],
    dto: CompleteVideoUploadDto,
    partCount: number,
    sizeBytes: number,
  ): { partNumber: number; etag: string }[] {
    const byNumber = new Map(received.map((part) => [part.partNumber, part]));
    const missing: number[] = [];
    for (let n = 1; n <= partCount; n += 1) if (!byNumber.has(n)) missing.push(n);
    const total = received.reduce(
      (sum, part) => sum + (part.partNumber <= partCount ? part.sizeBytes : 0),
      0,
    );
    if (missing.length > 0 || total !== sizeBytes) {
      throw AppException.badRequest(
        ErrorCode.UPLOAD_INVALID,
        missing.length > 0
          ? `Some parts have not been uploaded yet (${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ', …' : ''}).`
          : 'The uploaded parts do not add up to the file size. Upload the video again.',
        { missingParts: missing.slice(0, 100) },
      );
    }
    if (dto.parts) {
      const sent = new Map(dto.parts.map((part) => [part.partNumber, part.etag]));
      const mismatch = [...byNumber.values()].some(
        (part) => part.partNumber <= partCount && sent.get(part.partNumber) !== part.etag,
      );
      if (mismatch || sent.size !== partCount) {
        throw AppException.badRequest(
          ErrorCode.UPLOAD_INVALID,
          'The part list does not match the uploaded parts.',
        );
      }
    }
    return [...byNumber.values()]
      .filter((part) => part.partNumber <= partCount)
      .map((part) => ({ partNumber: part.partNumber, etag: part.etag }));
  }

  private async load(uploadId: string) {
    const session = await this.prisma.uploadSession.findUnique({ where: { id: uploadId } });
    if (!session) throw AppException.notFound('We could not find that upload.');
    return session;
  }

  private async loadPending(uploadId: string) {
    const session = await this.load(uploadId);
    if (session.status !== UploadStatus.PENDING) {
      throw AppException.conflict(
        ErrorCode.UPLOAD_SESSION_CLOSED,
        'This upload has already finished or been cancelled.',
      );
    }
    if (session.expiresAt.getTime() < Date.now()) {
      throw AppException.conflict(
        ErrorCode.UPLOAD_SESSION_CLOSED,
        'This upload has expired. Start it again.',
      );
    }
    return session;
  }

  private async markAborted(uploadId: string): Promise<void> {
    await this.prisma.uploadSession.updateMany({
      where: { id: uploadId, status: UploadStatus.PENDING },
      data: { status: UploadStatus.ABORTED },
    });
  }
}
