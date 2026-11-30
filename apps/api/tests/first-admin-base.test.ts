import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
  config: {
    NODE_ENV: 'test',
    SUPER_ADMIN_EMAIL: 'synthetic.admin@example.test',
    SUPER_ADMIN_PASSWORD: 'Synthetic-Only-731!Pass',
    BCRYPT_ROUNDS: 12,
  },
  permissionRows: [
    { key: 'synthetic.read', id: 'permission-1' },
    { key: 'synthetic.write', id: 'permission-2' },
  ],
  bcryptHash: vi.fn(),
  globalPrisma: {},
}));

vi.mock('bcryptjs', () => ({ default: { hash: fixtures.bcryptHash } }));
vi.mock('../src/common/config.js', () => ({ config: fixtures.config }));
vi.mock('../src/common/security-config.js', () => ({ assertSuperAdminPassword: vi.fn() }));
vi.mock('../src/common/prisma.js', () => ({ prisma: fixtures.globalPrisma, Prisma: {} }));
vi.mock('../src/common/settings.js', () => ({ SETTING_DEFAULTS: { synthetic_setting: { value: true, description: 'Synthetic fixture' } } }));
vi.mock('../src/modules/rbac/permissions.js', () => ({
  ALL_KEYS: ['synthetic.read', 'synthetic.write'],
  DEFAULT_ROLES: {
    'Super Admin': { description: 'Full access', permissions: ['synthetic.read', 'synthetic.write'] },
    'Synthetic Role': { description: 'Fixture role', permissions: ['synthetic.read'] },
  },
  PERMISSIONS: { 'synthetic.read': 'Read synthetic fixture', 'synthetic.write': 'Write synthetic fixture' },
  ROLE_DEPARTMENT: {},
}));

import * as seedModule from '../src/seed/base.js';

function transactionClient() {
  return {
    department: {
      upsert: vi.fn().mockResolvedValue({ id: 'department-management' }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'department-management' }),
    },
    permission: {
      upsert: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue(fixtures.permissionRows),
    },
    role: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }) => ({ id: `role-${data.name}` })),
      findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 'role-Super Admin' }),
    },
    rolePermission: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 2 }),
    },
    systemSetting: { upsert: vi.fn().mockResolvedValue({}) },
    user: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'synthetic-admin' }),
    },
    expenseCategory: { upsert: vi.fn().mockResolvedValue({}) },
  };
}

describe('existing seedBase transaction-client support', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixtures.bcryptHash.mockResolvedValue('synthetic-hash');
  });

  it('uses the supplied transaction client for all existing base-seed operations', async () => {
    const tx = transactionClient();
    const demo = vi.spyOn(seedModule, 'seedDemo');

    await seedModule.seedBase({ client: tx as never });

    expect(tx.department.upsert).toHaveBeenCalledTimes(6);
    expect(tx.permission.upsert).toHaveBeenCalledTimes(2);
    expect(tx.role.create).toHaveBeenCalledTimes(2);
    expect(tx.rolePermission.deleteMany).toHaveBeenCalledTimes(2);
    expect(tx.rolePermission.createMany).toHaveBeenCalledTimes(2);
    expect(tx.systemSetting.upsert).toHaveBeenCalledTimes(1);
    expect(tx.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        email: 'synthetic.admin@example.test',
        fullName: 'Afandy Admin',
        status: 'ACTIVE',
      }),
    }));
    expect(tx.expenseCategory.upsert).toHaveBeenCalledTimes(6);
    expect(fixtures.globalPrisma).toEqual({});
    expect(demo).not.toHaveBeenCalled();
  });

  it('does not create a duplicate account when the selected email already exists', async () => {
    const tx = transactionClient();
    tx.user.findUnique.mockResolvedValue({ id: 'existing-user' } as never);
    await seedModule.seedBase({ client: tx as never });
    expect(tx.user.create).not.toHaveBeenCalled();
  });
});
