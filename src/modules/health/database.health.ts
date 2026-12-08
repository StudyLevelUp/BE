import { Injectable, Logger } from '@nestjs/common';
import { type HealthIndicatorResult, HealthIndicatorService } from '@nestjs/terminus';
import { PrismaService } from '../../prisma/prisma.service';

/** A check slower than this counts as down, so a hung database fails the probe quickly. */
const TIMEOUT_MS = 3000;

/**
 * `SELECT 1` through the application's own pool. Terminus' built-in Prisma
 * indicator expects a plain PrismaClient; ours is a Prisma 7 client with a
 * driver adapter and extensions, so the ping is done directly.
 */
@Injectable()
export class DatabaseHealthIndicator {
  private readonly logger = new Logger(DatabaseHealthIndicator.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly health: HealthIndicatorService,
  ) {}

  async ping(key = 'database'): Promise<HealthIndicatorResult> {
    const indicator = this.health.check(key);
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`timed out after ${TIMEOUT_MS} ms`)),
            TIMEOUT_MS,
          );
        }),
      ]);
      return indicator.up({ responseTimeMs: Date.now() - started });
    } catch (error) {
      // Details go to the log, not to the public response.
      const reason = error instanceof Error ? error.message || error.name : String(error);
      this.logger.error(`Database health check failed: ${reason}`);
      return indicator.down('unreachable');
    } finally {
      clearTimeout(timer);
    }
  }
}
