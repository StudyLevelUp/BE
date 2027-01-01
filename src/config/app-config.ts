import { NodeEnv, type EnvironmentVariables } from './env.validation';
import { parseDurationToSeconds } from './duration';

const MB = 1024 * 1024;

const splitList = (value: string): string[] =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

export interface AppConfig {
  app: {
    nodeEnv: 'development' | 'test' | 'production';
    isProduction: boolean;
    port: number;
    logLevel: string;
    trustProxy: number;
    swaggerEnabled: boolean;
  };
  database: {
    url: string;
    poolMax: number;
    connectionTimeoutMs: number;
    idleTimeoutMs: number;
    statementTimeoutMs: number;
  };
  auth: {
    accessSecret: string;
    refreshSecret: string;
    tokenHashSecret: string;
    issuer: string;
    audience: string;
    accessTtlSeconds: number;
    refreshTtlSeconds: number;
    refreshTtlRememberSeconds: number;
    refreshReuseGraceSeconds: number;
    passwordResetTtlMinutes: number;
    passwordResetMaxCodeAttempts: number;
    tutorInviteTtlDays: number;
    loginMaxFailedAttempts: number;
    loginLockoutMinutes: number;
  };
  cookies: {
    domain: string | undefined;
    secure: boolean;
    sameSite: 'strict' | 'lax' | 'none';
  };
  cors: {
    origins: string[];
  };
  apps: {
    studentAppUrl: string;
    tutorAppUrl: string;
    apiPublicUrl: string;
  };
  storage: {
    endpoint: string | undefined;
    /** Endpoint in presigned URLs for browsers (S3_PUBLIC_ENDPOINT, else endpoint). */
    publicEndpoint: string | undefined;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle: boolean;
    hlsUrlTtlSeconds: number;
    fileUrlTtlSeconds: number;
  };
  uploads: {
    maxVideoBytes: number;
    maxImageBytes: number;
    maxDocumentBytes: number;
    partSizeBytes: number;
    sessionTtlHours: number;
    allowedVideoTypes: string[];
    allowedImageTypes: string[];
    allowedDocumentTypes: string[];
  };
  video: {
    provider: 'local' | 'ffmpeg' | 'webhook' | 'mux';
    webhookSecret: string;
    ffmpegPath: string;
    ffprobePath: string;
    mux: {
      tokenId: string | undefined;
      tokenSecret: string | undefined;
      /** Set (both) when playback is signed; null means public links. */
      signingKey: { id: string; privateKeyPem: string } | null;
      videoQuality: 'basic' | 'plus';
      /** The tutor app may upload straight to Mux. */
      directUpload: boolean;
    };
  };
  sms: {
    provider: 'console';
  };
  mail: {
    provider: 'console' | 'resend';
    resendApiKey: string | undefined;
    from: string;
  };
  /** Undefined turns "Continue with Google" off. */
  googleClientId: string | undefined;
  learning: {
    lessonAutocompleteThreshold: number;
    quizDefaultPassMark: number;
    reviewRequiresCompletion: boolean;
  };
  throttle: {
    ttlSeconds: number;
    limit: number;
  };
}

/** Mux shows the private key base64-encoded; a PEM pasted as is also works. */
function muxPrivateKeyPem(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('-----BEGIN')) return trimmed.replace(/\\n/g, '\n');
  return Buffer.from(trimmed, 'base64').toString('utf8');
}

export function buildAppConfig(env: EnvironmentVariables): AppConfig {
  return {
    app: {
      nodeEnv: env.NODE_ENV,
      isProduction: env.NODE_ENV === NodeEnv.Production,
      port: env.PORT,
      logLevel: env.LOG_LEVEL,
      trustProxy: env.TRUST_PROXY,
      swaggerEnabled: env.SWAGGER_ENABLED,
    },
    database: {
      url: env.DATABASE_URL,
      poolMax: env.DATABASE_POOL_MAX,
      connectionTimeoutMs: env.DATABASE_CONNECTION_TIMEOUT_MS,
      idleTimeoutMs: env.DATABASE_IDLE_TIMEOUT_MS,
      statementTimeoutMs: env.DATABASE_STATEMENT_TIMEOUT_MS,
    },
    auth: {
      accessSecret: env.JWT_ACCESS_SECRET,
      refreshSecret: env.JWT_REFRESH_SECRET,
      tokenHashSecret: env.TOKEN_HASH_SECRET,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      accessTtlSeconds: parseDurationToSeconds(env.JWT_ACCESS_TTL),
      refreshTtlSeconds: parseDurationToSeconds(env.JWT_REFRESH_TTL),
      refreshTtlRememberSeconds: parseDurationToSeconds(env.JWT_REFRESH_TTL_REMEMBER),
      refreshReuseGraceSeconds: env.REFRESH_REUSE_GRACE_SECONDS,
      passwordResetTtlMinutes: env.PASSWORD_RESET_TTL_MINUTES,
      passwordResetMaxCodeAttempts: env.PASSWORD_RESET_MAX_CODE_ATTEMPTS,
      tutorInviteTtlDays: env.TUTOR_INVITE_TTL_DAYS,
      loginMaxFailedAttempts: env.LOGIN_MAX_FAILED_ATTEMPTS,
      loginLockoutMinutes: env.LOGIN_LOCKOUT_MINUTES,
    },
    cookies: {
      domain: env.COOKIE_DOMAIN,
      secure: env.COOKIE_SECURE,
      sameSite: env.COOKIE_SAMESITE,
    },
    cors: {
      origins: splitList(env.CORS_ORIGINS),
    },
    apps: {
      studentAppUrl: env.STUDENT_APP_URL.replace(/\/+$/, ''),
      tutorAppUrl: env.TUTOR_APP_URL.replace(/\/+$/, ''),
      apiPublicUrl: env.API_PUBLIC_URL.replace(/\/+$/, ''),
    },
    storage: {
      endpoint: env.S3_ENDPOINT,
      publicEndpoint: env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT,
      region: env.S3_REGION,
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      hlsUrlTtlSeconds: env.SIGNED_URL_TTL_HLS_SECONDS,
      fileUrlTtlSeconds: env.SIGNED_URL_TTL_FILE_SECONDS,
    },
    uploads: {
      maxVideoBytes: env.UPLOAD_MAX_VIDEO_MB * MB,
      maxImageBytes: env.UPLOAD_MAX_IMAGE_MB * MB,
      maxDocumentBytes: env.UPLOAD_MAX_DOCUMENT_MB * MB,
      partSizeBytes: env.UPLOAD_PART_SIZE_MB * MB,
      sessionTtlHours: env.UPLOAD_SESSION_TTL_HOURS,
      allowedVideoTypes: splitList(env.UPLOAD_ALLOWED_VIDEO_TYPES),
      allowedImageTypes: splitList(env.UPLOAD_ALLOWED_IMAGE_TYPES),
      allowedDocumentTypes: splitList(env.UPLOAD_ALLOWED_DOCUMENT_TYPES),
    },
    video: {
      provider: env.VIDEO_PROCESSING_PROVIDER,
      webhookSecret: env.VIDEO_WEBHOOK_SECRET,
      ffmpegPath: env.FFMPEG_PATH,
      ffprobePath: env.FFPROBE_PATH,
      mux: {
        tokenId: env.MUX_TOKEN_ID,
        tokenSecret: env.MUX_TOKEN_SECRET,
        signingKey:
          env.MUX_SIGNING_KEY_ID && env.MUX_SIGNING_KEY_PRIVATE
            ? {
                id: env.MUX_SIGNING_KEY_ID,
                privateKeyPem: muxPrivateKeyPem(env.MUX_SIGNING_KEY_PRIVATE),
              }
            : null,
        videoQuality: env.MUX_VIDEO_QUALITY,
        directUpload: env.MUX_DIRECT_UPLOAD,
      },
    },
    sms: {
      provider: env.SMS_PROVIDER,
    },
    mail: {
      provider: env.MAIL_PROVIDER,
      resendApiKey: env.RESEND_API_KEY || undefined,
      from: env.MAIL_FROM,
    },
    googleClientId: env.GOOGLE_CLIENT_ID || undefined,
    learning: {
      lessonAutocompleteThreshold: env.LESSON_AUTOCOMPLETE_THRESHOLD,
      quizDefaultPassMark: env.QUIZ_DEFAULT_PASS_MARK,
      reviewRequiresCompletion: env.REVIEW_REQUIRES_COMPLETION,
    },
    throttle: {
      ttlSeconds: env.THROTTLE_TTL_SECONDS,
      limit: env.THROTTLE_LIMIT,
    },
  };
}
