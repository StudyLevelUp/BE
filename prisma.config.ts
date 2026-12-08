// Prisma 7 configuration. Prisma no longer loads .env on its own, so dotenv is
// imported explicitly. The datasource URL lives here, not in schema.prisma.
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
