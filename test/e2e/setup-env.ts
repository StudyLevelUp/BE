import { config } from 'dotenv';

/**
 * Runs in each test worker before the test file is imported, so the app's
 * ConfigModule sees these values (process.env wins over .env files).
 */
config({ path: ['.env.local', '.env'], quiet: true });

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL is not set (see global-setup.ts).');

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl,
  LOG_LEVEL: 'silent',
  SWAGGER_ENABLED: 'false',
  CORS_ORIGINS: 'http://localhost:5173,http://localhost:5174',
  VIDEO_PROCESSING_PROVIDER: 'local',
  SMS_PROVIDER: 'console',
  // Reuse of a rotated refresh token is detected at once, without waiting.
  REFRESH_REUSE_GRACE_SECONDS: '0',
});
