import { VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { AppConfigService } from './config/config.module';

/** BIGINT ids (Prisma `bigint`) are sent to clients as decimal strings. */
export function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

/**
 * HTTP-level setup shared by main.ts and the e2e tests, so tests exercise the
 * same prefix, versioning, cookies, CORS and JSON handling as production.
 * (Pipes, filters, interceptors and guards are APP_* providers in CommonModule.)
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get<AppConfigService>(ConfigService);
  const appConfig = config.get('app', { infer: true });
  const corsOrigins = new Set(config.get('cors', { infer: true }).origins);

  app.set('trust proxy', appConfig.trustProxy);
  app.set('json replacer', jsonReplacer);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  app.enableCors({
    origin: (origin, callback) => {
      // Non-browser clients send no Origin; browsers must be on the allow-list.
      callback(null, origin === undefined || corsOrigins.has(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-App', 'X-Client-Type', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    maxAge: 600,
  });

  app.setGlobalPrefix('api', { exclude: ['health'] });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
}
