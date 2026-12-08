import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';

/** Revoked/expired rows are kept a day for reuse detection and audit, then removed. */
const RETENTION_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AuthMaintenanceService {
  private readonly logger = new Logger(AuthMaintenanceService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'auth-token-cleanup' })
  async purgeExpiredTokens(): Promise<void> {
    const cutoff = new Date(Date.now() - RETENTION_MS);
    const sessions = await this.prisma.userSession.deleteMany({
      where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] },
    });
    const tokens = await this.prisma.authToken.deleteMany({
      where: { OR: [{ expiresAt: { lt: cutoff } }, { consumedAt: { lt: cutoff } }] },
    });
    if (sessions.count > 0 || tokens.count > 0) {
      this.logger.log(
        { sessions: sessions.count, tokens: tokens.count },
        'Purged expired auth records',
      );
    }
  }
}
