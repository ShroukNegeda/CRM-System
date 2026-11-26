import { describe, expect, it } from 'vitest';
import { templateMessageBody } from '../src/modules/inbox/inbox.routes.js';
import { rolePermissionKeys } from '../src/modules/rbac/rbac.routes.js';
import { ALL_KEYS } from '../src/modules/rbac/permissions.js';

describe('bounded Zod request collections', () => {
  it('accepts up to 50 template parameters and bounds each string', () => {
    expect(templateMessageBody.safeParse({ name: 'approved_template', params: Array(50).fill('x'.repeat(1000)) }).success).toBe(true);
    expect(templateMessageBody.safeParse({ name: 'approved_template', params: Array(51).fill('x') }).success).toBe(false);
    expect(templateMessageBody.safeParse({ name: 'approved_template', params: ['x'.repeat(1001)] }).success).toBe(false);
  });

  it('accepts known unique permissions but rejects duplicates, unknown keys, and oversized lists', () => {
    expect(rolePermissionKeys.safeParse(ALL_KEYS).success).toBe(true);
    expect(rolePermissionKeys.safeParse([ALL_KEYS[0], ALL_KEYS[0]]).success).toBe(false);
    expect(rolePermissionKeys.safeParse(['not.a.permission']).success).toBe(false);
    expect(rolePermissionKeys.safeParse(Array(ALL_KEYS.length + 1).fill(ALL_KEYS[0])).success).toBe(false);
  });
});
