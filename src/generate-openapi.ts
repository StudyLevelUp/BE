import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { createOpenApiDocument } from './openapi';

/**
 * Writes the OpenAPI spec to a file (default `docs/openapi.json`) without
 * starting the server or opening a database connection:
 *   npm run openapi            (builds first, so the DTO schemas are complete)
 *   node dist/generate-openapi.js [output-path]
 * Needs the same environment variables as the API (e.g. a .env file).
 */
async function generate(): Promise<void> {
  const output = resolve(process.argv[2] ?? 'docs/openapi.json');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
  configureApp(app);
  const document = createOpenApiDocument(app);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
  await app.close();
  const operations = Object.values(document.paths).reduce(
    (count, item) => count + Object.keys(item).length,
    0,
  );
  console.log(`OpenAPI spec written to ${output} (${operations} operations).`);
}

generate().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
