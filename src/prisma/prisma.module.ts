import {
  Global,
  Inject,
  Logger,
  Module,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfigService } from '../config/config.module';
import { createPrismaClient } from './prisma.client';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [
    {
      provide: PrismaService,
      inject: [ConfigService],
      useFactory: (config: AppConfigService) =>
        createPrismaClient(
          config.get('database', { infer: true }),
          config.get('app', { infer: true }).logLevel === 'trace',
        ),
    },
  ],
  exports: [PrismaService],
})
export class PrismaModule implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(PrismaModule.name);

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    await this.prisma.$connect();
    this.logger.log('Database connection pool ready');
  }

  /** Runs on SIGTERM/SIGINT because main.ts calls enableShutdownHooks(). */
  async onApplicationShutdown(signal?: string): Promise<void> {
    await this.prisma.$disconnect();
    this.logger.log(`Database connection pool closed${signal ? ` (${signal})` : ''}`);
  }
}
