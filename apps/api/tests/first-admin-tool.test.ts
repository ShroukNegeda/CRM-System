import { describe, expect, it, vi } from 'vitest';
import {
  REQUIRED_FIRST_ADMIN_MIGRATIONS,
  inspectFirstAdminPassword,
  readFirstAdminPreflight,
  runSeedTransaction,
  validateFirstAdminPreflight,
  validateFirstAdminResult,
  validateNeonConnectionString,
} from '../src/seed/first-admin-tool.js';

const fakeHost = 'ep-synthetic-test.c-1.aws.neon.tech';
const treasuryPermissions = Array.from({ length: 8 }, (_, index) => ({
  key: `synthetic.permission.${index}`,
  description: `Synthetic permission ${index}`,
}));

function validSnapshot() {
  return {
    identity: { db: 'neondb', role: 'neondb_owner', schema: 'public' },
    tables: ['Department', 'Role', 'Permission', 'RolePermission', 'User', 'SystemSetting', 'ExpenseCategory', 'Team', 'ChannelAccount', '_prisma_migrations'],
    counts: { users: 0, roles: 0, departments: 0, role_permissions: 0, settings: 0, expense_categories: 0, teams: 0, channel_accounts: 0 },
    permissions: treasuryPermissions,
    migrations: REQUIRED_FIRST_ADMIN_MIGRATIONS.map((migration_name) => ({ migration_name, finished_at: new Date(), rolled_back_at: null })),
  };
}

describe('isolated first-admin setup safety', () => {
  it('enforces the Unicode-aware 16-character and bcrypt UTF-8 byte policy', () => {
    expect(Object.values(inspectFirstAdminPassword('Synthetic-Test-Pass-731!')).every(Boolean)).toBe(true);
    expect(Object.values(inspectFirstAdminPassword('Synthetic-\u{0627}\u{062e}\u{062a}\u{0628}\u{0627}\u{0631}-731!')).every(Boolean)).toBe(true);
    expect(inspectFirstAdminPassword('Short1!').minimumCharactersMet).toBe(false);
    expect(inspectFirstAdminPassword(`${'A'.repeat(71)}1!`).bcryptByteLimitMet).toBe(false);
    expect(inspectFirstAdminPassword('12345678901234567890').containsLetter).toBe(false);
    expect(inspectFirstAdminPassword('Synthetic-Password-Only').containsNumber).toBe(false);
    expect(inspectFirstAdminPassword('ChangeMe123!').isNotDefault).toBe(false);
  });

  it('accepts a Neon URI with percent-encoded reserved password characters and required TLS', () => {
    const uri = `postgresql://synthetic_user:p%40ss%3Aword%2Fpart%3Fq%23f%26p%25@${fakeHost}/neondb?sslmode=require&channel_binding=require`;
    const result = validateNeonConnectionString(uri, fakeHost);
    expect(result.diagnostic).toMatchObject({
      schemeValid: true, hostnameIsNeon: true, hostnameMatchesExpected: true,
      credentialsEncodingValid: true, sslmodeValid: true, channelBindingValid: true,
    });
    expect(JSON.stringify(result.diagnostic)).not.toContain('synthetic_user');
  });

  it('rejects host mismatch, unencrypted TLS mode, and malformed credentials', () => {
    expect(() => validateNeonConnectionString(
      `postgres://u:p@${fakeHost}/neondb?sslmode=require`, 'ep-other.neon.tech',
    )).toThrow(/hostname did not match/);
    expect(() => validateNeonConnectionString(
      `postgres://u:p@${fakeHost}/neondb?sslmode=prefer`, fakeHost,
    )).toThrow(/require TLS/);
    expect(() => validateNeonConnectionString(
      `postgres://u:p%ZZ@${fakeHost}/neondb?sslmode=require`, fakeHost,
    )).toThrow(/incorrectly encoded/);
  });

  it('only passes preflight for the exact identity, empty setup tables, permission baseline, and migrations', () => {
    const snapshot = validSnapshot();
    expect(validateFirstAdminPreflight(snapshot, treasuryPermissions, [...REQUIRED_FIRST_ADMIN_MIGRATIONS]).setupTablesEmpty).toBe(true);
    expect(() => validateFirstAdminPreflight(
      { ...snapshot, identity: { ...snapshot.identity, role: 'production_role' } },
      treasuryPermissions,
      [...REQUIRED_FIRST_ADMIN_MIGRATIONS],
    )).toThrow(/identity/);
    expect(() => validateFirstAdminPreflight(
      { ...snapshot, counts: { ...snapshot.counts, users: 1 } },
      treasuryPermissions,
      [...REQUIRED_FIRST_ADMIN_MIGRATIONS],
    )).toThrow(/empty setup tables/);
    expect(() => validateFirstAdminPreflight(
      { ...snapshot, populatedOtherTables: ['Customer'] },
      treasuryPermissions,
      [...REQUIRED_FIRST_ADMIN_MIGRATIONS],
    )).toThrow(/Unexpected public tables/);
    expect(() => validateFirstAdminPreflight(
      { ...snapshot, permissions: treasuryPermissions.slice(1) },
      treasuryPermissions,
      [...REQUIRED_FIRST_ADMIN_MIGRATIONS],
    )).toThrow(/eight expected/);
    expect(() => validateFirstAdminPreflight(
      { ...snapshot, migrations: snapshot.migrations.map((row, index) => index ? row : { ...row, finished_at: null }) },
      treasuryPermissions,
      [...REQUIRED_FIRST_ADMIN_MIGRATIONS],
    )).toThrow(/incomplete or rolled back/);
  });

  it('runs a complete read-only PostgreSQL preflight using only SELECT statements', async () => {
    const snapshot = validSnapshot();
    const statements: string[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        statements.push(sql);
        if (!/^\s*SELECT\b/i.test(sql)) throw new Error('synthetic read-only client rejected a write');
        if (sql.includes('current_database()')) return { rows: [snapshot.identity] };
        if (sql.includes('information_schema.tables')) return { rows: snapshot.tables.map((table_name) => ({ table_name })) };
        if (sql.includes('AS users')) return { rows: [snapshot.counts] };
        if (sql.includes('FROM public."Permission"')) return { rows: snapshot.permissions };
        if (sql.includes('FROM public."_prisma_migrations"')) return { rows: snapshot.migrations };
        if (sql.includes('UNION ALL')) return { rows: snapshot.tables.filter((table) => !['Permission', '_prisma_migrations'].includes(table)).map((table_name) => ({ table_name, row_count: 0 })) };
        throw new Error('Unexpected synthetic query shape');
      }),
    };
    const report = await readFirstAdminPreflight(client, treasuryPermissions, [...REQUIRED_FIRST_ADMIN_MIGRATIONS]);
    expect(report.setupTablesEmpty).toBe(true);
    expect(statements.length).toBeGreaterThanOrEqual(6);
    expect(statements.every((statement) => /^\s*SELECT\b/i.test(statement))).toBe(true);
  });

  it('verifies one active Super Admin, correct role/department, complete permissions, and source-derived counts', () => {
    const keys = ['permission.a', 'permission.b'];
    const checked = validateFirstAdminResult({
      users: [{ email: 'synthetic.admin@example.test', fullName: 'Afandy Admin', status: 'ACTIVE', roleName: 'Super Admin', departmentType: 'MANAGEMENT', permissions: keys }],
      counts: { users: 1, roles: 10, departments: 6, settings: 11, expense_categories: 6, permissions: 2, role_permissions: 2, teams: 0, channel_accounts: 0 },
    }, { email: 'synthetic.admin@example.test', fullName: 'Afandy Admin', roleCount: 10, departmentCount: 6, settingCount: 11, expenseCategoryCount: 6, permissionKeys: keys, rolePermissionCount: 2 });
    expect(checked.verified).toBe(true);
    expect(() => validateFirstAdminResult({
      users: [{ email: 'synthetic.admin@example.test', fullName: 'Afandy Admin', status: 'ACTIVE', roleName: 'Super Admin', departmentType: 'MANAGEMENT', permissions: ['permission.a'] }],
      counts: { users: 1, roles: 10, departments: 6, settings: 11, expense_categories: 6, permissions: 2, role_permissions: 2, teams: 0, channel_accounts: 0 },
    }, { email: 'synthetic.admin@example.test', fullName: 'Afandy Admin', roleCount: 10, departmentCount: 6, settingCount: 11, expenseCategoryCount: 6, permissionKeys: keys, rolePermissionCount: 2 })).toThrow(/permissions/);
  });

  it('runs the existing seedBase through one serializable transaction and refuses duplicate users', async () => {
    const seedBase = vi.fn().mockResolvedValue(undefined);
    const verify = vi.fn().mockResolvedValue({ verified: true });
    const checkBeforeSeed = vi.fn().mockResolvedValue(undefined);
    const tx = { user: { findUnique: vi.fn().mockResolvedValue(null) } };
    const transactionOptions: unknown[] = [];
    const prisma = {
      $transaction: vi.fn(async (callback: (value: typeof tx) => Promise<unknown>, options: unknown) => {
        transactionOptions.push(options);
        return callback(tx);
      }),
    };
    const Prisma = { TransactionIsolationLevel: { Serializable: 'Serializable' } };
    await expect(runSeedTransaction(prisma, Prisma, seedBase, 'synthetic.admin@example.test', verify, checkBeforeSeed)).resolves.toEqual({ verified: true });
    expect(checkBeforeSeed).toHaveBeenCalledOnce();
    expect(seedBase).toHaveBeenCalledWith({ client: expect.any(Object) });
    expect(seedBase.mock.calls[0][0].client).not.toBe(tx);
    expect(transactionOptions[0]).toEqual({ isolationLevel: 'Serializable', maxWait: 10_000, timeout: 120_000 });

    tx.user.findUnique.mockResolvedValueOnce({ id: 'existing-test-user' });
    seedBase.mockClear();
    let duplicateFailure: any;
    try { await runSeedTransaction(prisma, Prisma, seedBase, 'synthetic.admin@example.test', verify); }
    catch (error) { duplicateFailure = error; }
    expect(duplicateFailure).toMatchObject({ safePhase: 'duplicate-check.user.findUnique' });
    expect(seedBase).not.toHaveBeenCalled();
  });

  it('rolls back a transaction when post-seed verification fails', async () => {
    let rolledBack = false;
    const prisma = {
      $transaction: vi.fn(async (callback) => {
        try { return await callback({ user: { findUnique: vi.fn().mockResolvedValue(null) } }); }
        catch (error) { rolledBack = true; throw error; }
      }),
    };
    const seedBase = vi.fn().mockResolvedValue(undefined);
    let failure: any;
    try { await runSeedTransaction(
      prisma,
      { TransactionIsolationLevel: { Serializable: 'Serializable' } },
      seedBase,
      'synthetic.admin@example.test',
      async () => { throw new Error('synthetic verification failure'); },
    ); } catch (error) { failure = error; }
    expect(failure).toMatchObject({ safePhase: 'post-seed verification' });
    expect(failure.message).not.toContain('synthetic verification failure');
    expect(rolledBack).toBe(true);
  });

  it('reports simulated P2028 phase safely and rolls back all staged writes', async () => {
    const p2028 = Object.assign(new Error('Transaction already closed after timeout'), {
      code: 'P2028',
      meta: { error: 'Interactive transaction expired; synthetic secret omitted' },
    });
    const stagedWrites: string[] = [];
    const committedWrites: string[] = [];
    const tx = {
      user: { findUnique: vi.fn().mockResolvedValue(null) },
      permission: { upsert: vi.fn().mockRejectedValue(p2028) },
    };
    const prisma = {
      $transaction: vi.fn(async (callback: (value: typeof tx) => Promise<unknown>, _options: unknown) => {
        try {
          const result = await callback(tx);
          committedWrites.push(...stagedWrites);
          return result;
        } catch (error) {
          stagedWrites.splice(0);
          throw error;
        }
      }),
    };
    const seedBase = vi.fn(async ({ client }: { client: typeof tx }) => {
      stagedWrites.push('synthetic-write');
      await client.permission.upsert({});
    });
    let failure: any;
    try {
      await runSeedTransaction(
        prisma,
        { TransactionIsolationLevel: { Serializable: 'Serializable' } },
        seedBase,
        'synthetic.admin@example.test',
        async () => ({ verified: true }),
      );
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({
      code: 'P2028',
      safePhase: 'seedBase.permission.upsert',
      safeReason: 'interactive_transaction_expired',
    });
    expect(String(failure.message)).not.toContain('synthetic secret');
    expect(stagedWrites).toEqual([]);
    expect(committedWrites).toEqual([]);
    expect(prisma.$transaction).toHaveBeenCalledOnce();
  });
});
