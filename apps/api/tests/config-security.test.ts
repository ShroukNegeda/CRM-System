import { describe, expect, it } from 'vitest';
import { assertSuperAdminPassword, DEFAULT_SUPER_ADMIN_PASSWORD } from '../src/common/security-config.js';

describe('production Super Admin password configuration', () => {
  it('rejects a missing production password', () => {
    expect(() => assertSuperAdminPassword('production', undefined)).toThrow(/non-default SUPER_ADMIN_PASSWORD/);
  });

  it('rejects the default production password', () => {
    expect(() => assertSuperAdminPassword('production', DEFAULT_SUPER_ADMIN_PASSWORD)).toThrow(/non-default SUPER_ADMIN_PASSWORD/);
  });

  it('accepts a configured production password and preserves the development default', () => {
    expect(() => assertSuperAdminPassword('production', 'A-Strong-Production-Password9')).not.toThrow();
    expect(() => assertSuperAdminPassword('development', DEFAULT_SUPER_ADMIN_PASSWORD)).not.toThrow();
  });
});
