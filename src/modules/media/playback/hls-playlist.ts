import { posix } from 'node:path';

/**
 * HLS playlist rewriting for private buckets (DESIGN A22).
 *
 * Playlists are served by the API under `/media/playback/<token>/<path>`, a
 * URL tree that mirrors the storage keys below the video's HLS folder. So:
 * - references to other playlists (`*.m3u8`) stay relative: the player
 *   resolves them against the API URL, which carries the playback token;
 * - every other reference (media segments, fMP4 init segments, keys) is
 *   replaced by a presigned storage URL.
 * References that escape the video's folder, or are already absolute, are
 * left untouched (a foreign absolute URL is the provider's business; an
 * escaping relative path simply fails to load).
 */

const URI_ATTRIBUTE = /URI="([^"]*)"/g;
const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

export type SignKey = (storageKey: string) => Promise<string>;

/** True when `key` is `baseDir` itself or lies below it. */
export function isWithin(baseDir: string, key: string): boolean {
  return key === baseDir || key.startsWith(`${baseDir}/`);
}

/**
 * Resolves the playlist path requested by the player (`720p/index.m3u8`)
 * to a storage key below `baseDir`, or null when it is not a playlist inside
 * the folder (path traversal, other file types).
 */
export function resolvePlaylistKey(baseDir: string, requestedPath: string): string | null {
  if (requestedPath.length === 0 || requestedPath.length > 512) return null;
  if (requestedPath.includes('\\') || requestedPath.includes('\0')) return null;
  const key = posix.normalize(posix.join(baseDir, requestedPath));
  if (!isWithin(baseDir, key) || key === baseDir) return null;
  return key.toLowerCase().endsWith('.m3u8') ? key : null;
}

function isPlaylistReference(uri: string): boolean {
  const path = uri.split(/[?#]/, 1)[0] ?? '';
  return path.toLowerCase().endsWith('.m3u8');
}

/** Rewrites one URI found in the playlist stored at `playlistKey`. */
async function rewriteUri(uri: string, playlistKey: string, baseDir: string, sign: SignKey) {
  if (uri.length === 0 || ABSOLUTE_URL.test(uri) || uri.startsWith('/')) return uri;
  if (isPlaylistReference(uri)) return uri;
  const path = uri.split(/[?#]/, 1)[0] ?? '';
  const key = posix.normalize(posix.join(posix.dirname(playlistKey), path));
  if (!isWithin(baseDir, key) || key === baseDir) return uri;
  return sign(key);
}

/**
 * Returns the playlist with every segment URI presigned. `sign` is called
 * once per distinct key.
 */
export async function rewriteHlsPlaylist(
  text: string,
  playlistKey: string,
  baseDir: string,
  sign: SignKey,
): Promise<string> {
  const cache = new Map<string, Promise<string>>();
  const cachedSign: SignKey = (key) => {
    let url = cache.get(key);
    if (!url) {
      url = sign(key);
      cache.set(key, url);
    }
    return url;
  };

  const lines = text.split(/\r?\n/);
  const output: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      output.push(line);
    } else if (trimmed.startsWith('#')) {
      const uris = [...trimmed.matchAll(URI_ATTRIBUTE)].map((match) => match[1] ?? '');
      let rewritten = trimmed;
      for (const uri of uris) {
        const replacement = await rewriteUri(uri, playlistKey, baseDir, cachedSign);
        rewritten = rewritten.replace(`URI="${uri}"`, `URI="${replacement}"`);
      }
      output.push(rewritten);
    } else {
      output.push(await rewriteUri(trimmed, playlistKey, baseDir, cachedSign));
    }
  }
  return output.join('\n');
}
