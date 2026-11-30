import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';
import { resolvePrismaDatabaseUrl } from './prisma-env.js';

// Preserve locally supplied .env support while never allowing a guessed local
// database to be selected when DATABASE_URL is missing. dotenv does not replace
// variables already present in the process environment.
const dotenvResult = dotenv.config({ override: false });
const databaseUrl = resolvePrismaDatabaseUrl(
  process.env.DATABASE_URL,
  dotenvResult.parsed?.DATABASE_URL,
);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  datasource: { url: databaseUrl },
});
