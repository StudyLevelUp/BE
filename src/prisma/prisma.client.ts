import { PrismaPg } from '@prisma/adapter-pg';
import type { ITXClientDenyList } from '@prisma/client/runtime/client';
import { PrismaClient } from '../generated/prisma/client';
import type { AppConfig } from '../config/app-config';
import { archivableQuizQuestionsExtension } from './extensions/archivable-quiz-questions.extension';

/**
 * Builds the Prisma 7 client: a `pg` pool via the required driver adapter,
 * configured explicitly (the `pg` driver has no connect timeout by default),
 * plus the client extensions used across the app.
 */
export function createPrismaClient(db: AppConfig['database'], logQueries = false) {
  const adapter = new PrismaPg({
    connectionString: db.url,
    max: db.poolMax,
    connectionTimeoutMillis: db.connectionTimeoutMs,
    idleTimeoutMillis: db.idleTimeoutMs,
    statement_timeout: db.statementTimeoutMs,
    application_name: 'al-courses-api',
  });

  // No 'error' channel: Prisma would print every failed invocation to stdout,
  // including expected ones (P2002 -> 409, P2025 -> 404) and, for some
  // errors, the argument values (personal data). Errors are thrown anyway;
  // AllExceptionsFilter maps them and logs only real failures, via pino.
  const base = new PrismaClient({
    adapter,
    log: logQueries ? ['query', 'warn'] : ['warn'],
    // Prisma's default (5 s) aborts short interactive transactions (refresh,
    // login) when the API is busy, e.g. during a video encode, or the remote
    // DB is slow. Same limit as DATABASE_STATEMENT_TIMEOUT_MS's default.
    // Calls that need longer pass their own timeout.
    transactionOptions: { maxWait: 5_000, timeout: 15_000 },
  });

  return base.$extends(archivableQuizQuestionsExtension);
}

export type ExtendedPrismaClient = ReturnType<typeof createPrismaClient>;

/** Client available inside `prisma.$transaction(async (tx) => ...)`. */
export type PrismaTx = Omit<ExtendedPrismaClient, ITXClientDenyList>;
