import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

if (existsSync('../../.env')) process.loadEnvFile('../../.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // The owner connection. The API itself uses DATABASE_URL.
  // `prisma generate` never connects, so it may run without this set.
  datasource: { url: process.env.MIGRATION_DATABASE_URL ?? '' },
});
