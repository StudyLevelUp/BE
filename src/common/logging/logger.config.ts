import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import type { AppConfig } from '../../config/app-config';

export const REQUEST_ID_HEADER = 'x-request-id';
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;
/** Playback tokens travel in the URL path (`/media/playback/<token>/...`). */
const PLAYBACK_TOKEN_IN_PATH = /(\/media\/playback\/)[^/?]+/;

/** Request path without the query string, with playback tokens redacted. */
export function loggablePath(url: string): string {
  return (url.split('?')[0] ?? '').replace(PLAYBACK_TOKEN_IN_PATH, '$1[REDACTED]');
}

/**
 * pino-pretty is a dev dependency: the production image does not have it, so
 * the pretty transport is used only when it can be loaded.
 */
function prettyTransportAvailable(): boolean {
  try {
    require.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

/** Reuses a well-formed incoming X-Request-Id, otherwise generates one. */
export function resolveRequestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers[REQUEST_ID_HEADER];
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  const id = candidate && SAFE_REQUEST_ID.test(candidate) ? candidate : randomUUID();
  res.setHeader('X-Request-Id', id);
  return id;
}

/**
 * Structured JSON logs. Never logged: credentials, tokens, cookies, request
 * bodies, query strings (signed URLs) or playback tokens (in the path).
 */
export function buildLoggerParams(app: AppConfig['app']): Params {
  return {
    pinoHttp: {
      level: app.logLevel,
      genReqId: resolveRequestId,
      customProps: () => ({ service: 'al-courses-api' }),
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          '*.password',
          '*.currentPassword',
          '*.newPassword',
          '*.token',
          '*.refreshToken',
          '*.accessToken',
          '*.code',
          '*.email',
          '*.phone',
        ],
        censor: '[REDACTED]',
      },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          path: loggablePath(req.url),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      autoLogging: { ignore: (req) => (req.url ?? '').startsWith('/health') },
      transport:
        app.nodeEnv === 'development' && prettyTransportAvailable()
          ? { target: 'pino-pretty', options: { singleLine: true, translateTime: 'SYS:HH:MM:ss' } }
          : undefined,
    },
  };
}
