import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../../src/app.module';
import { configureApp } from '../../../src/app.setup';
import { StorageService } from '../../../src/modules/media/storage/storage.service';
import { PrismaService } from '../../../src/prisma/prisma.service';
import { InMemoryStorageService } from './in-memory-storage';

export interface TestApp {
  app: NestExpressApplication;
  server: Server;
  /** The app's own client, for fixtures the API has no endpoint for (the back-office admin). */
  prisma: PrismaService;
  storage: InMemoryStorageService;
  close(): Promise<void>;
}

/**
 * Boots the real AppModule the way main.ts does (same body parsing, prefix,
 * versioning, cookies and global pipes/guards), with in-memory storage.
 */
export async function createTestApp(): Promise<TestApp> {
  const storage = new InMemoryStorageService();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(StorageService)
    .useValue(storage)
    .compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    rawBody: true,
    logger: false,
  });
  configureApp(app);
  await app.init();

  return {
    app,
    server: app.getHttpServer(),
    prisma: app.get(PrismaService),
    storage,
    close: () => app.close(),
  };
}
