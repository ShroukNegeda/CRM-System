import dotenv from 'dotenv';
import { z } from 'zod';
import { assertSuperAdminPassword, DEFAULT_SUPER_ADMIN_PASSWORD } from './security-config.js';

const enabledFlag = z.enum(['true', 'false']).default('true').transform((value) => value === 'true');

dotenv.config({ path: process.env.NODE_ENV === 'test' ? '.env.test' : '.env' });

export const runtimeConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().url(),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be 32 bytes hex (64 chars)'),
  PHONE_HASH_PEPPER: z.string().min(4),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  WEB_URL: z.string().default('http://localhost:5173'),
  STORAGE_DIR: z.string().default('./storage'),
  SMTP_URL: z.string().optional().default(''),
  APP_NAME: z.string().default('Afandy - Travel'),
  MAIL_FROM: z.string().default('crm@example.com'),
  SUPER_ADMIN_EMAIL: z.string().email().default('admin@example.com'),
  SUPER_ADMIN_PASSWORD: z.string().min(8).optional(),
  // Meta
  META_MODE: z.enum(['mock', 'live']).default('mock'),
  META_APP_ID: z.string().default(''),
  META_APP_SECRET: z.string().default(''),
  META_VERIFY_TOKEN: z.string().default(''),
  WHATSAPP_VERIFY_TOKEN: z.string().default(''),
  META_WEBHOOK_URL: z.union([z.literal(''), z.string().url()]).default(''),
  META_GRAPH_VERSION: z.string().default('v27.0'),
  // Hostinger test mode can disable Socket.IO and process webhooks inline.
  // Defaults preserve the existing production runtime behavior.
  SOCKET_IO_ENABLED: enabledFlag,
  WEBHOOK_PROCESSING_MODE: z.enum(['queued', 'inline']).default('queued'),
  // Security / tuning
  BCRYPT_ROUNDS: z.coerce.number().default(12),
  RATE_LIMIT_ENABLED: z.coerce.boolean().default(true),
}).refine((value) => value.WEBHOOK_PROCESSING_MODE !== 'inline' || !value.SOCKET_IO_ENABLED, {
  message: 'Inline webhook processing requires SOCKET_IO_ENABLED=false',
  path: ['WEBHOOK_PROCESSING_MODE'],
});

const parsed = runtimeConfigSchema.safeParse(process.env);
if (!parsed.success) {
  // Fail fast with a readable message
  console.error('❌ Invalid environment configuration:\n', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const config = {
  ...parsed.data,
  SUPER_ADMIN_PASSWORD: parsed.data.SUPER_ADMIN_PASSWORD ?? DEFAULT_SUPER_ADMIN_PASSWORD,
  isProd: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  corsOrigins: parsed.data.CORS_ORIGINS.split(',').map((s) => s.trim()),
};
try {
  assertSuperAdminPassword(parsed.data.NODE_ENV, parsed.data.SUPER_ADMIN_PASSWORD);
} catch (err) {
  console.error(`❌ Refusing to start: ${(err as Error).message}`);
  process.exit(1);
}
if (config.isProd && config.JWT_ACCESS_SECRET.startsWith('change-me')) {
  console.error('❌ Refusing to start in production with default secrets');
  process.exit(1);
}
if (config.isProd && (config.META_MODE !== 'live' || !config.META_APP_ID || !config.META_APP_SECRET || !config.META_VERIFY_TOKEN || !config.WHATSAPP_VERIFY_TOKEN || !config.META_WEBHOOK_URL.startsWith('https://'))) {
  console.error('❌ Refusing to start in production without live Meta credentials, WhatsApp verification token, and a public HTTPS webhook URL');
  process.exit(1);
}
