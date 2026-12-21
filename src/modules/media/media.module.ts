import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { AppConfigService } from '../../config/config.module';
import { DocumentUploadService } from './documents/document-upload.service';
import { ImageUploadService } from './images/image-upload.service';
import { MediaFilesService } from './media-files.service';
import { MediaUrlService } from './media-url.service';
import { PlaybackController } from './playback/playback.controller';
import { PlaybackService } from './playback/playback.service';
import { StorageService } from './storage/storage.service';
import { FfmpegVideoProcessingProvider } from './video/ffmpeg-video-processing.provider';
import { LocalVideoProcessingProvider } from './video/local-video-processing.provider';
import { MuxClient } from './video/mux/mux.client';
import { MuxStatusPoller } from './video/mux/mux-status.poller';
import { MuxVideoProcessingProvider } from './video/mux/mux-video-processing.provider';
import { TutorVideosController } from './video/tutor-videos.controller';
import { VideoLibraryService } from './video/video-library.service';
import { VideoProcessingProvider } from './video/video-processing.provider';
import { VideoStatusService } from './video/video-status.service';
import { VideoUploadsService } from './video/video-uploads.service';
import { VideoWebhookController } from './video/video-webhook.controller';
import { WebhookVideoProcessingProvider } from './video/webhook-video-processing.provider';

/**
 * Media shared by every feature: signed file URLs, protected HLS playback,
 * image and document uploads, resumable video uploads and the processing
 * pipeline. Global, because catalogue, tutors, courses and curriculum all
 * render or attach media.
 */
@Global()
@Module({
  // Secrets are passed per call: playback tokens have their own audience.
  imports: [JwtModule.register({})],
  controllers: [PlaybackController, TutorVideosController, VideoWebhookController],
  providers: [
    MediaUrlService,
    MediaFilesService,
    PlaybackService,
    ImageUploadService,
    DocumentUploadService,
    VideoStatusService,
    VideoLibraryService,
    VideoUploadsService,
    MuxClient,
    MuxStatusPoller,
    {
      provide: VideoProcessingProvider,
      inject: [ConfigService, StorageService, VideoStatusService, MuxClient],
      useFactory: (
        config: AppConfigService,
        storage: StorageService,
        status: VideoStatusService,
        mux: MuxClient,
      ) => {
        const video = config.get('video', { infer: true });
        const { isProduction } = config.get('app', { infer: true });
        switch (video.provider) {
          case 'local':
            return new LocalVideoProcessingProvider(storage, status);
          case 'ffmpeg':
            return new FfmpegVideoProcessingProvider(storage, status, {
              ffmpeg: video.ffmpegPath,
              ffprobe: video.ffprobePath,
              requireOnStart: isProduction,
            });
          case 'webhook':
            return new WebhookVideoProcessingProvider();
          case 'mux':
            return new MuxVideoProcessingProvider(mux, storage);
        }
      },
    },
  ],
  exports: [
    MediaUrlService,
    MediaFilesService,
    PlaybackService,
    ImageUploadService,
    DocumentUploadService,
    VideoLibraryService,
  ],
})
export class MediaModule {}
