import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { ExposeId } from '../../../common/serialization/expose';

/** How to play one video: an HLS master playlist URL that expires (S-PLY-06, S-PLY-13). */
export class PlaybackDto {
  @ExposeId('Video id')
  videoId!: bigint;

  @ApiProperty({
    example: 'https://api.example.lk/api/v1/media/playback/eyJ.../master.m3u8',
    description: 'Give this URL to hls.js (or the native player on Safari). No auth header needed.',
  })
  @Expose()
  manifestUrl!: string;

  @ApiProperty({ description: 'After this time, request a new playback URL' })
  @Expose()
  expiresAt!: Date;

  @ApiProperty({ nullable: true, type: Number })
  @Expose()
  durationSeconds!: number | null;

  @ApiProperty({
    example: ['360p', '720p'],
    description: 'Quality variants in the master playlist (S-PLY-13)',
  })
  @Expose()
  qualities!: string[];

  @ApiProperty({ nullable: true, type: String, description: 'Poster image (signed URL)' })
  @Expose()
  thumbnailUrl!: string | null;
}
