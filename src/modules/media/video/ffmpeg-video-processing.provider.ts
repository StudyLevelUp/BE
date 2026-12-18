import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { availableParallelism, constants as osConstants, setPriority, tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { VideoQuality } from '../../../generated/prisma/enums';
import { StorageService } from '../storage/storage.service';
import {
  VideoProcessingProvider,
  type VideoProcessingRequest,
  type VideoRenditionResult,
} from './video-processing.provider';
import { VideoStatusService } from './video-status.service';

/** HLS ladder, lowest first. Only rungs no taller than the source are made (always 360p). */
const LADDER = [
  { quality: VideoQuality.Q360P, name: '360p', height: 360, videoKbps: 800 },
  { quality: VideoQuality.Q720P, name: '720p', height: 720, videoKbps: 2500 },
  { quality: VideoQuality.Q1080P, name: '1080p', height: 1080, videoKbps: 5000 },
] as const;

const AUDIO_KBPS = 128;
const SEGMENT_SECONDS = 6;
/** ffmpeg reads the source through a presigned URL that must outlive the encode. */
const SOURCE_URL_TTL_SECONDS = 12 * 3600;
const UPLOAD_CONCURRENCY = 8;
/**
 * Encoder threads: half the cores at most, so an encode never takes the
 * whole machine and the API (auth, DB transactions) keeps answering.
 */
const ENCODE_THREADS = Math.max(1, Math.floor(availableParallelism() / 2));

const CONTENT_TYPES: Record<string, string> = {
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.jpg': 'image/jpeg',
};

/**
 * Path for ffmpeg arguments with forward slashes: on Windows, ffmpeg copies
 * backslashes into the master playlist (`360p\index.m3u8`), which players reject.
 */
function ffmpegPath(...parts: string[]): string {
  return join(...parts)
    .split(sep)
    .join('/');
}

export interface FfmpegPaths {
  ffmpeg: string;
  ffprobe: string;
  /** Refuse to start when ffmpeg/ffprobe cannot be run (production). */
  requireOnStart?: boolean;
}

interface Probe {
  durationSeconds: number;
  height: number;
  hasAudio: boolean;
}

/**
 * VIDEO_PROCESSING_PROVIDER=ffmpeg: transcodes in this process with ffmpeg
 * (must be installed). Reads the source straight from storage through a
 * presigned URL, writes a 360p/720p/1080p HLS ladder and a thumbnail to a
 * temp folder, uploads it under `videos/<id>/`, then marks the video READY.
 *
 * `start` returns at once; jobs run one at a time, at low CPU priority and
 * on at most half the cores, so encodes do not starve the API. A job interrupted by a restart leaves the video PROCESSING: upload
 * it again. Fine for a single server in the first phase; move to a separate
 * worker (same code) when uploads grow.
 */
@Injectable()
export class FfmpegVideoProcessingProvider extends VideoProcessingProvider implements OnModuleInit {
  private readonly logger = new Logger(FfmpegVideoProcessingProvider.name);
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly storage: StorageService,
    private readonly status: VideoStatusService,
    private readonly paths: FfmpegPaths,
  ) {
    super();
  }

  /**
   * Checks at boot that ffmpeg and ffprobe run, so a wrong FFMPEG_PATH /
   * FFPROBE_PATH (e.g. a Windows path copied into a Linux container) is
   * reported at deploy time instead of failing every upload.
   */
  async onModuleInit(): Promise<void> {
    const tools = [
      { name: 'FFMPEG_PATH', command: this.paths.ffmpeg },
      { name: 'FFPROBE_PATH', command: this.paths.ffprobe },
    ];
    for (const tool of tools) {
      try {
        await this.exec(tool.command, ['-version']);
      } catch (error: unknown) {
        const message =
          `VIDEO_PROCESSING_PROVIDER=ffmpeg but "${tool.command}" cannot be run. ` +
          `Install ffmpeg or fix ${tool.name} (leave it unset in Docker).`;
        if (this.paths.requireOnStart) throw new Error(message, { cause: error });
        this.logger.error({ err: error }, message);
      }
    }
  }

  start(request: VideoProcessingRequest): Promise<{ jobId: string | null }> {
    this.queue = this.queue.then(() => this.run(request));
    return Promise.resolve({ jobId: null });
  }

  private async run(request: VideoProcessingRequest): Promise<void> {
    const videoId = request.videoId.toString();
    const startedAt = Date.now();
    const workDir = await mkdtemp(join(tmpdir(), `alc-video-${videoId}-`));
    try {
      this.logger.log({ videoId }, 'Transcoding started');
      const source = await this.storage.presignGet(request.sourceKey, SOURCE_URL_TTL_SECONDS);
      const probe = await this.probe(source);
      const rungs = LADDER.filter((rung, i) => i === 0 || rung.height <= probe.height);

      await this.encodeHls(source, probe, rungs, workDir);
      const hasThumbnail = await this.thumbnail(source, probe, workDir);
      await this.uploadFolder(workDir, request.outputPrefix);

      const renditions: VideoRenditionResult[] = rungs.map((rung) => ({
        quality: rung.quality,
        bitrateKbps: rung.videoKbps + (probe.hasAudio ? AUDIO_KBPS : 0),
        playlistKey: `${request.outputPrefix}${rung.name}/index.m3u8`,
      }));
      await this.status.apply(
        { videoId: request.videoId },
        {
          status: 'READY',
          hlsManifestKey: `${request.outputPrefix}master.m3u8`,
          durationSeconds: Math.max(1, Math.round(probe.durationSeconds)),
          renditions,
          thumbnailKey: hasThumbnail ? `${request.outputPrefix}thumbnail.jpg` : null,
        },
      );
      this.logger.log(
        { videoId, renditions: rungs.map((r) => r.name), ms: Date.now() - startedAt },
        'Transcoding finished',
      );
    } catch (error: unknown) {
      this.logger.error({ err: error, videoId }, 'Transcoding failed');
      await this.status
        .apply(
          { videoId: request.videoId },
          {
            status: 'FAILED',
            failureReason:
              'The video could not be processed. Check that the file plays, then upload it again.',
          },
        )
        .catch((applyError: unknown) => {
          // e.g. the video was deleted while it was being processed
          this.logger.warn({ err: applyError, videoId }, 'Could not record the failure');
        });
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async probe(source: string): Promise<Probe> {
    const output = await this.exec(this.paths.ffprobe, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      source,
    ]);
    const info = JSON.parse(output) as {
      format?: { duration?: string };
      streams?: { codec_type?: string; height?: number; duration?: string }[];
    };
    const video = info.streams?.find((stream) => stream.codec_type === 'video');
    if (!video?.height) throw new Error('The file has no video stream');
    const durationSeconds = Number(info.format?.duration ?? video.duration);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new Error('Could not read the video duration');
    }
    return {
      durationSeconds,
      height: video.height,
      hasAudio: info.streams?.some((stream) => stream.codec_type === 'audio') ?? false,
    };
  }

  private async encodeHls(
    source: string,
    probe: Probe,
    rungs: readonly (typeof LADDER)[number][],
    workDir: string,
  ): Promise<void> {
    const n = rungs.length;
    const filter = [
      `[0:v]split=${n}${rungs.map((_, i) => `[s${i}]`).join('')}`,
      ...rungs.map((rung, i) => `[s${i}]scale=-2:${rung.height}[v${i}]`),
    ].join(';');

    const args = [
      '-hide_banner',
      '-nostats',
      '-y',
      '-filter_threads',
      '1',
      '-i',
      source,
      '-filter_complex',
      filter,
    ];
    rungs.forEach((rung, i) => {
      args.push('-map', `[v${i}]`);
      if (probe.hasAudio) args.push('-map', '0:a:0');
      args.push(
        `-b:v:${i}`,
        `${rung.videoKbps}k`,
        `-maxrate:v:${i}`,
        `${Math.round(rung.videoKbps * 1.07)}k`,
        `-bufsize:v:${i}`,
        `${rung.videoKbps * 1.5}k`,
      );
    });
    args.push(
      '-threads',
      String(ENCODE_THREADS),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-profile:v',
      'main',
      '-pix_fmt',
      'yuv420p',
      '-sc_threshold',
      '0',
      // Keyframe at every segment boundary, so all renditions switch cleanly.
      '-force_key_frames',
      `expr:gte(t,n_forced*${SEGMENT_SECONDS})`,
    );
    if (probe.hasAudio) args.push('-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`, '-ac', '2');
    args.push(
      '-f',
      'hls',
      '-hls_time',
      String(SEGMENT_SECONDS),
      '-hls_playlist_type',
      'vod',
      '-hls_flags',
      'independent_segments',
      '-hls_segment_filename',
      ffmpegPath(workDir, '%v', 'seg_%04d.ts'),
      '-master_pl_name',
      'master.m3u8',
      '-var_stream_map',
      rungs
        .map((rung, i) =>
          probe.hasAudio ? `v:${i},a:${i},name:${rung.name}` : `v:${i},name:${rung.name}`,
        )
        .join(' '),
      ffmpegPath(workDir, '%v', 'index.m3u8'),
    );
    await this.exec(this.paths.ffmpeg, args);
  }

  /** A frame a third of the way in (at most 5 s), 720p at most. False if ffmpeg could not grab one. */
  private async thumbnail(source: string, probe: Probe, workDir: string): Promise<boolean> {
    const at = Math.min(5, probe.durationSeconds / 3).toFixed(2);
    try {
      await this.exec(this.paths.ffmpeg, [
        '-hide_banner',
        '-y',
        '-ss',
        at,
        '-i',
        source,
        '-frames:v',
        '1',
        '-vf',
        `scale=-2:${Math.min(720, probe.height)}`,
        '-q:v',
        '3',
        ffmpegPath(workDir, 'thumbnail.jpg'),
      ]);
      return true;
    } catch (error: unknown) {
      this.logger.warn({ err: error }, 'Could not make a thumbnail');
      return false;
    }
  }

  private async uploadFolder(workDir: string, prefix: string): Promise<void> {
    const files = (await readdir(workDir, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
    // Playlists last, so a reader never sees a playlist before its segments.
    files.sort((a, b) => Number(a.endsWith('.m3u8')) - Number(b.endsWith('.m3u8')));

    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const file = files[next++];
        const key = prefix + relative(workDir, file).split(sep).join('/');
        const extension = file.slice(file.lastIndexOf('.'));
        await this.storage.putObject(
          key,
          await readFile(file),
          CONTENT_TYPES[extension] ?? 'application/octet-stream',
        );
      }
    };
    await Promise.all(Array.from({ length: UPLOAD_CONCURRENCY }, worker));
  }

  /** Runs a command; resolves with stdout, rejects with the end of stderr. */
  private exec(command: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { windowsHide: true });
      if (child.pid !== undefined) {
        try {
          // Below the API's own priority, so requests are served first.
          setPriority(child.pid, osConstants.priority.PRIORITY_LOW);
        } catch {
          // Not permitted on this system: run at normal priority.
        }
      }
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-4000);
      });
      child.on('error', (error) =>
        reject(new Error(`Could not run ${command} (is ffmpeg installed?): ${error.message}`)),
      );
      child.on('close', (code) => {
        if (code === 0) resolve(stdout);
        else reject(new Error(`${command} exited with code ${code}: ${stderr.trim()}`));
      });
    });
  }
}
