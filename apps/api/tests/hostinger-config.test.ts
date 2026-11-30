import { describe, expect, it } from 'vitest';
import { runtimeConfigSchema } from '../src/common/config.js';

const required = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/crm_test',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  ENCRYPTION_KEY: 'c'.repeat(64),
  PHONE_HASH_PEPPER: 'test-pepper',
};

describe('Hostinger test-mode configuration', () => {
  it('preserves the existing Socket.IO and queued-processing defaults', () => {
    const result = runtimeConfigSchema.safeParse(required);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.SOCKET_IO_ENABLED).toBe(true);
      expect(result.data.WEBHOOK_PROCESSING_MODE).toBe('queued');
    }
  });

  it('accepts explicit inline processing only with Socket.IO disabled', () => {
    const result = runtimeConfigSchema.safeParse({ ...required, SOCKET_IO_ENABLED: 'false', WEBHOOK_PROCESSING_MODE: 'inline' });
    expect(result.success).toBe(true);
    expect(runtimeConfigSchema.safeParse({ ...required, SOCKET_IO_ENABLED: 'true', WEBHOOK_PROCESSING_MODE: 'inline' }).success).toBe(false);
    expect(runtimeConfigSchema.safeParse({ ...required, SOCKET_IO_ENABLED: 'off' }).success).toBe(false);
  });

  it('keeps Production defaults unchanged when the flags are omitted', () => {
    const result = runtimeConfigSchema.safeParse({ ...required, NODE_ENV: 'production', SUPER_ADMIN_PASSWORD: 'Unique test admin password!' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.SOCKET_IO_ENABLED).toBe(true);
      expect(result.data.WEBHOOK_PROCESSING_MODE).toBe('queued');
    }
  });
});
