import { Controller, Get, Header, Param } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../../common/decorators/auth.decorators';
import { ErrorResponseDto } from '../../../common/dto/error-response.dto';
import { PLAYBACK_ROUTE, PlaybackService } from './playback.service';

const HLS_CONTENT_TYPE = 'application/vnd.apple.mpegurl';

/**
 * HLS playlists for the players. Authorization is the opaque token in the
 * path (issued by the student, catalogue or tutor endpoints), so hls.js and
 * Safari's native player can fetch it without an Authorization header.
 */
@ApiTags('Media playback')
@Controller(PLAYBACK_ROUTE)
export class PlaybackController {
  constructor(private readonly playback: PlaybackService) {}

  @Get(':token/*path')
  @Public()
  @Header('Content-Type', HLS_CONTENT_TYPE)
  @Header('Cache-Control', 'private, no-store')
  // The apps run on other origins. Helmet's default (same-origin) makes
  // browsers block the playlist when a <video> element loads it natively.
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  @ApiOperation({
    summary: 'HLS playlist with signed segment URLs (S-PLY-06, S-PLY-13, S-CRS-02)',
    description:
      'Returns the master or a variant playlist. Segment lines are presigned storage URLs; ' +
      'playlist references stay relative to this endpoint.',
  })
  @ApiParam({ name: 'token', description: 'Playback token from a playback response' })
  @ApiParam({ name: 'path', description: 'Playlist path, e.g. master.m3u8 or 720p/index.m3u8' })
  @ApiProduces(HLS_CONTENT_TYPE)
  @ApiOkResponse({ description: 'M3U8 playlist', schema: { type: 'string' } })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Expired or invalid token' })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  playlist(@Param('token') token: string, @Param('path') path: string | string[]): Promise<string> {
    return this.playback.renderPlaylist(token, Array.isArray(path) ? path.join('/') : path);
  }
}
