import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../../src/app.module';
import { configureApp } from '../../../src/app.setup';
import { GoogleIdentityService } from '../../../src/modules/auth/signup/google-identity.service';
import { MailService } from '../../../src/modules/mail/mail.service';
import { StorageService } from '../../../src/modules/media/storage/storage.service';
import { PrismaService } from '../../../src/prisma/prisma.service';
import { FakeGoogle, Outbox } from './fakes';
import { InMemoryStorageService } from './in-memory-storage';

export interface TestApp {
  app: NestExpressApplication;
  server: Server;
  /** The app's own client, for fixtures the API has no endpoint for (the back-office admin). */
  prisma: PrismaService;
  storage: InMemoryStorageService;
  mail: Outbox;
  google: FakeGoogle;
  close(): Promise<void>;
}

/**
 * Boots the real AppModule the way main.ts does (same body parsing, prefix,
 * versioning, cookies and global pipes/guards), with in-memory storage and email.
 */
export async function createTestApp(): Promise<TestApp> {
  const storage = new InMemoryStorageService();
  const mail = new Outbox();
  const google = new FakeGoogle();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(StorageService)
    .useValue(storage)
    .overrideProvider(MailService)
    .useValue(mail)
    .overrideProvider(GoogleIdentityService)
    .useValue(google)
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
    mail,
    google,
    close: () => app.close(),
  };
}
