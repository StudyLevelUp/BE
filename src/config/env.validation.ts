import { plainToInstance, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';
import { AppConfig, buildAppConfig } from './app-config';
import { DURATION_PATTERN } from './duration';

export enum NodeEnv {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

const toBoolean = ({ value }: { value: unknown }): unknown => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalised = value.trim().toLowerCase();
    if (normalised === 'true' || normalised === '1') return true;
    if (normalised === 'false' || normalised === '0' || normalised === '') return false;
  }
  return value;
};

const toNumber = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

const emptyToUndefined = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const MIME_LIST = /^[a-z0-9.+-]+\/[a-z0-9.+-]+(,[a-z0-9.+-]+\/[a-z0-9.+-]+)*$/i;

/**
 * Every environment variable the API reads. Validation runs once at startup
 * (ConfigModule.forRoot({ validate })) and the process exits on any error.
 */
export class EnvironmentVariables {
  // Runtime
  @IsEnum(NodeEnv)
  NODE_ENV: NodeEnv = NodeEnv.Development;

  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(65_535)
  PORT = 3000;

  @IsIn(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
  LOG_LEVEL = 'info';

  @Transform(toNumber)
  @IsInt()
  @Min(0)
  @Max(10)
  TRUST_PROXY = 0;

  @Transform(toBoolean)
  @IsBoolean()
  SWAGGER_ENABLED = true;

  // Database
  @IsString()
  @Matches(/^postgres(ql)?:\/\//, { message: 'DATABASE_URL must be a postgresql:// URL' })
  DATABASE_URL!: string;

  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(200)
  DATABASE_POOL_MAX = 10;

  @Transform(toNumber)
  @IsInt()
  @Min(100)
  DATABASE_CONNECTION_TIMEOUT_MS = 5000;

  @Transform(toNumber)
  @IsInt()
  @Min(1000)
  DATABASE_IDLE_TIMEOUT_MS = 10_000;

  @Transform(toNumber)
  @IsInt()
  @Min(1000)
  DATABASE_STATEMENT_TIMEOUT_MS = 15_000;

  // Auth
  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET!: string;

  @IsString()
  @MinLength(32)
  JWT_REFRESH_SECRET!: string;

  @IsString()
  @MinLength(32)
  TOKEN_HASH_SECRET!: string;

  @IsString()
  @IsNotEmpty()
  JWT_ISSUER = 'al-courses-api';

  @IsString()
  @IsNotEmpty()
  JWT_AUDIENCE = 'al-courses-apps';

  @Matches(DURATION_PATTERN)
  JWT_ACCESS_TTL = '15m';

  @Matches(DURATION_PATTERN)
  JWT_REFRESH_TTL = '1d';

  @Matches(DURATION_PATTERN)
  JWT_REFRESH_TTL_REMEMBER = '30d';

  @Transform(toNumber)
  @IsInt()
  @Min(0)
  @Max(120)
  REFRESH_REUSE_GRACE_SECONDS = 10;

  @Transform(toNumber)
  @IsInt()
  @Min(5)
  @Max(24 * 60)
  PASSWORD_RESET_TTL_MINUTES = 30;

  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(20)
  PASSWORD_RESET_MAX_CODE_ATTEMPTS = 5;

  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(30)
  TUTOR_INVITE_TTL_DAYS = 7;

  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(100)
  LOGIN_MAX_FAILED_ATTEMPTS = 5;

  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(24 * 60)
  LOGIN_LOCKOUT_MINUTES = 15;

  // Cookies and CORS
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  COOKIE_DOMAIN?: string;

  @Transform(toBoolean)
  @IsBoolean()
  COOKIE_SECURE = true;

  @IsIn(['strict', 'lax', 'none'])
  COOKIE_SAMESITE: 'strict' | 'lax' | 'none' = 'strict';

  @IsString()
  @IsNotEmpty()
  CORS_ORIGINS!: string;

  @IsUrl({ require_tld: false, require_protocol: true })
  STUDENT_APP_URL!: string;

  @IsUrl({ require_tld: false, require_protocol: true })
  TUTOR_APP_URL!: string;

  /** Public base URL of this API (absolute HLS playlist URLs for the players). */
  @IsUrl({ require_tld: false, require_protocol: true })
  API_PUBLIC_URL!: string;

  // Storage
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUrl({ require_tld: false, require_protocol: true })
  S3_ENDPOINT?: string;

  /**
   * Endpoint put into presigned URLs that browsers open (downloads, HLS
   * segments, upload parts), when it differs from S3_ENDPOINT: e.g. the API
   * runs in Docker and reaches MinIO as http://minio:9000, but the browser
   * needs http://localhost:9000. Defaults to S3_ENDPOINT.
   */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsUrl({ require_tld: false, require_protocol: true })
  S3_PUBLIC_ENDPOINT?: string;

  @IsString()
  @IsNotEmpty()
  S3_REGION = 'us-east-1';

  @IsString()
  @IsNotEmpty()
  S3_BUCKET!: string;

  @IsString()
  @IsNotEmpty()
  S3_ACCESS_KEY_ID!: string;

  @IsString()
  @IsNotEmpty()
  S3_SECRET_ACCESS_KEY!: string;

  @Transform(toBoolean)
  @IsBoolean()
  S3_FORCE_PATH_STYLE = false;

  @Transform(toNumber)
  @IsInt()
  @Min(30)
  @Max(3600)
  SIGNED_URL_TTL_HLS_SECONDS = 600;

  @Transform(toNumber)
  @IsInt()
  @Min(30)
  @Max(3600)
  SIGNED_URL_TTL_FILE_SECONDS = 300;

  // Uploads
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  UPLOAD_MAX_VIDEO_MB = 4096;

  @Transform(toNumber)
  @IsInt()
  @Min(1)
  UPLOAD_MAX_IMAGE_MB = 5;

  @Transform(toNumber)
  @IsInt()
  @Min(1)
  UPLOAD_MAX_DOCUMENT_MB = 25;

  // S3 multipart parts must be at least 5 MiB (except the last part)
  @Transform(toNumber)
  @IsInt()
  @Min(5)
  @Max(512)
  UPLOAD_PART_SIZE_MB = 16;

  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(7 * 24)
  UPLOAD_SESSION_TTL_HOURS = 24;

  @Matches(MIME_LIST)
  UPLOAD_ALLOWED_VIDEO_TYPES = 'video/mp4,video/quicktime,video/x-matroska,video/webm';

  @Matches(MIME_LIST)
  UPLOAD_ALLOWED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp';

  @Matches(MIME_LIST)
  UPLOAD_ALLOWED_DOCUMENT_TYPES = 'application/pdf';

  // Video processing
  @IsIn(['local', 'ffmpeg', 'webhook', 'mux'])
  VIDEO_PROCESSING_PROVIDER: 'local' | 'ffmpeg' | 'webhook' | 'mux' = 'local';

  /** ffmpeg and ffprobe executables (VIDEO_PROCESSING_PROVIDER=ffmpeg); default: on PATH. */
  @IsOptional()
  @IsString()
  FFMPEG_PATH = 'ffmpeg';

  @IsOptional()
  @IsString()
  FFPROBE_PATH = 'ffprobe';

  @IsString()
  @MinLength(32)
  VIDEO_WEBHOOK_SECRET!: string;

  /** Mux access token (VIDEO_PROCESSING_PROVIDER=mux): Settings → Access Tokens, Mux Video read + write. */
  @IsOptional()
  @IsString()
  MUX_TOKEN_ID?: string;

  @IsOptional()
  @IsString()
  MUX_TOKEN_SECRET?: string;

  /**
   * Mux signing key (Settings → Signing Keys): with both set, videos are
   * created with a signed playback policy and every link expires. Without
   * them, playback links are public (testing only).
   */
  @IsOptional()
  @IsString()
  MUX_SIGNING_KEY_ID?: string;

  /** The signing key's private key as Mux shows it (base64 of the PEM). */
  @IsOptional()
  @IsString()
  MUX_SIGNING_KEY_PRIVATE?: string;

  /**
   * Let the tutor app upload straight to Mux (GET /tutor/video-uploads/options
   * tells it). Off: tutors upload to our storage as before. Needs MUX_TOKEN_*.
   */
  @Transform(toBoolean)
  @IsBoolean()
  MUX_DIRECT_UPLOAD = false;

  /** Mux encoding tier: basic (cheapest, on the free plan) or plus. */
  @IsIn(['basic', 'plus'])
  MUX_VIDEO_QUALITY: 'basic' | 'plus' = 'basic';

  // SMS
  @IsIn(['console'])
  SMS_PROVIDER = 'console' as const;

  // Email
  /** console = writes to the log (development); resend = sends through resend.com. */
  @IsIn(['console', 'resend'])
  MAIL_PROVIDER: 'console' | 'resend' = 'console';

  @IsOptional()
  @IsString()
  RESEND_API_KEY?: string;

  /** The sender; its domain must be verified at Resend. */
  @IsString()
  @IsNotEmpty()
  MAIL_FROM = 'eLearner <no-reply@elearner.lk>';

  /** OAuth client id of "Continue with Google"; leave out to turn it off. */
  @IsOptional()
  @IsString()
  GOOGLE_CLIENT_ID?: string;

  // Learning rules
  @Transform(toNumber)
  @IsNumber()
  @Min(0.5)
  @Max(1)
  LESSON_AUTOCOMPLETE_THRESHOLD = 0.9;

  @Transform(toNumber)
  @IsNumber()
  @Min(1)
  @Max(100)
  QUIZ_DEFAULT_PASS_MARK = 80;

  @Transform(toBoolean)
  @IsBoolean()
  REVIEW_REQUIRES_COMPLETION = true;

  // Rate limiting
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  THROTTLE_TTL_SECONDS = 60;

  @Transform(toNumber)
  @IsInt()
  @Min(1)
  THROTTLE_LIMIT = 120;
}

/**
 * ConfigModule `validate` hook: validates raw env vars, fails fast with every
 * problem listed, and returns the typed, nested {@link AppConfig}.
 */
export function validateEnv(raw: Record<string, unknown>): AppConfig {
  const env = plainToInstance(EnvironmentVariables, raw, {
    exposeDefaultValues: true,
    enableImplicitConversion: false,
  });
  const errors = validateSync(env, { skipMissingProperties: false, whitelist: false });
  if (errors.length > 0) {
    const details = errors
      .map((e) => `  - ${e.property}: ${Object.values(e.constraints ?? {}).join('; ')}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  if (env.COOKIE_SAMESITE === 'none' && !env.COOKIE_SECURE) {
    throw new Error(
      'Invalid environment configuration:\n  - COOKIE_SAMESITE=none requires COOKIE_SECURE=true',
    );
  }
  if (
    (env.VIDEO_PROCESSING_PROVIDER === 'mux' || env.MUX_DIRECT_UPLOAD) &&
    (!env.MUX_TOKEN_ID || !env.MUX_TOKEN_SECRET)
  ) {
    throw new Error(
      'Invalid environment configuration:\n  - VIDEO_PROCESSING_PROVIDER=mux and MUX_DIRECT_UPLOAD=true require MUX_TOKEN_ID and MUX_TOKEN_SECRET',
    );
  }
  if (env.MAIL_PROVIDER === 'resend' && !env.RESEND_API_KEY) {
    throw new Error(
      'Invalid environment configuration:\n  - MAIL_PROVIDER=resend requires RESEND_API_KEY',
    );
  }
  if (!env.MUX_SIGNING_KEY_ID !== !env.MUX_SIGNING_KEY_PRIVATE) {
    throw new Error(
      'Invalid environment configuration:\n  - set both MUX_SIGNING_KEY_ID and MUX_SIGNING_KEY_PRIVATE, or neither',
    );
  }
  if (env.NODE_ENV === NodeEnv.Production && env.VIDEO_PROCESSING_PROVIDER === 'local') {
    throw new Error(
      'Invalid environment configuration:\n  - VIDEO_PROCESSING_PROVIDER=local is a development stub and cannot run in production',
    );
  }
  return buildAppConfig(env);
}
