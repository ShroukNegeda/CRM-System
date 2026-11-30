export const REQUIRED_FIRST_ADMIN_MIGRATIONS = [
  '20260101000000_init',
  '20261119000000_treasury_payments',
  '20261120000000_meta_webhook_durable_processing',
  '20261125000000_payment_date_unknown_legacy',
] as const;

export const FIRST_ADMIN_TABLES = [
  'Department', 'Role', 'Permission', 'RolePermission', 'User',
  'SystemSetting', 'ExpenseCategory', 'Team', 'ChannelAccount', '_prisma_migrations',
] as const;

const EMPTY_SETUP_COUNTS = [
  'users', 'roles', 'departments', 'role_permissions', 'settings',
  'expense_categories', 'teams', 'channel_accounts',
] as const;

export function inspectFirstAdminPassword(password: string) {
  return {
    minimumCharactersMet: Array.from(password).length >= 16,
    bcryptByteLimitMet: Buffer.byteLength(password, 'utf8') <= 72,
    containsLetter: /\p{L}/u.test(password),
    containsNumber: /\p{N}/u.test(password),
    isNotDefault: password !== 'ChangeMe123!',
  };
}

export function validateNeonConnectionString(connectionString: string, expectedHost: string) {
  const result = {
    empty: connectionString.trim().length === 0,
    schemeValid: false,
    hostnamePresent: false,
    hostnameIsNeon: false,
    hostnameMatchesExpected: false,
    usernamePresent: false,
    passwordPresent: false,
    databasePresent: false,
    credentialsEncodingValid: false,
    sslmodeValid: false,
    channelBindingValid: true,
  };
  if (result.empty || connectionString !== connectionString.trim()) {
    throw new Error('DATABASE_URL is empty or has surrounding whitespace.');
  }
  let parsed: URL;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL could not be parsed; the value was not displayed.');
  }
  result.schemeValid = ['postgres:', 'postgresql:'].includes(parsed.protocol.toLowerCase());
  if (!result.schemeValid) throw new Error('DATABASE_URL must use postgres:// or postgresql://.');
  const normalizedHost = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const normalizedExpected = expectedHost.trim().toLowerCase().replace(/\.$/, '');
  result.hostnamePresent = normalizedHost.length > 0;
  result.hostnameIsNeon = normalizedHost.endsWith('.neon.tech');
  result.hostnameMatchesExpected = normalizedHost === normalizedExpected;
  result.usernamePresent = parsed.username.length > 0;
  result.passwordPresent = parsed.password.length > 0;
  result.databasePresent = decodeURIComponent(parsed.pathname.replace(/^\//, '')).length > 0;
  const authority = connectionString.slice(connectionString.indexOf('://') + 3).split(/[/?#]/, 1)[0];
  const atIndex = authority.lastIndexOf('@');
  const userInfo = atIndex >= 0 ? authority.slice(0, atIndex) : '';
  const colon = userInfo.indexOf(':');
  const containsControl = Array.from(userInfo).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
  result.credentialsEncodingValid = (authority.match(/@/g) ?? []).length === 1 &&
    colon > 0 && colon < userInfo.length - 1 && !/%(?![0-9a-f]{2})/i.test(userInfo) &&
    !/[\s\\/?#]/.test(userInfo) && !containsControl;
  const sslModes = parsed.searchParams.getAll('sslmode').map((mode) => mode.toLowerCase());
  result.sslmodeValid = sslModes.length === 1 && ['require', 'verify-full'].includes(sslModes[0]);
  const channelBindings = parsed.searchParams.getAll('channel_binding').map((mode) => mode.toLowerCase());
  result.channelBindingValid = channelBindings.length <= 1 && channelBindings.every((mode) => ['require', 'prefer', 'disable'].includes(mode));
  if (!result.hostnameIsNeon || !result.hostnameMatchesExpected) throw new Error('DATABASE_URL hostname did not match the confirmed Neon endpoint.');
  if (!result.usernamePresent || !result.passwordPresent || !result.databasePresent || !result.credentialsEncodingValid) throw new Error('DATABASE_URL credentials or database path are incomplete or incorrectly encoded.');
  if (!result.sslmodeValid || !result.channelBindingValid) throw new Error('DATABASE_URL must require TLS and use a supported channel_binding option.');
  return { parsed, diagnostic: result };
}

export function validateFirstAdminPreflight(snapshot: {
  identity: { db: string; role: string; schema: string };
  tables: string[];
  counts: Record<string, number>;
  permissions: Array<{ key: string; description: string | null }>;
  migrations: Array<{ migration_name: string; finished_at: unknown; rolled_back_at: unknown }>;
  populatedOtherTables?: string[];
}, expectedTreasury: Array<{ key: string; description: string }>, localMigrations: string[]) {
  if (snapshot.identity.db !== 'neondb' || snapshot.identity.role !== 'neondb_owner' || snapshot.identity.schema !== 'public') {
    throw new Error('Connected database identity must be neondb/neondb_owner/public.');
  }
  const missingTables = FIRST_ADMIN_TABLES.filter((table) => !snapshot.tables.includes(table));
  if (missingTables.length) throw new Error('Required schema tables are missing: ' + missingTables.join(', '));
  if (snapshot.populatedOtherTables?.length) throw new Error('Unexpected public tables contain data; refusing setup.');
  for (const key of EMPTY_SETUP_COUNTS) {
    if (Number(snapshot.counts[key]) !== 0) throw new Error('Preflight requires empty setup tables; table count check failed.');
  }
  const permissions = new Map(snapshot.permissions.map((row) => [row.key, row.description]));
  if (permissions.size !== expectedTreasury.length || expectedTreasury.length !== 8) {
    throw new Error('Permission table does not contain exactly the eight expected migration permissions.');
  }
  for (const expected of expectedTreasury) {
    if (permissions.get(expected.key) !== expected.description) throw new Error('Existing permission rows differ from the migration and source catalog.');
  }
  const required = [...REQUIRED_FIRST_ADMIN_MIGRATIONS].sort();
  const local = [...localMigrations].sort();
  const applied = snapshot.migrations.map((row) => row.migration_name).sort();
  if (JSON.stringify(local) !== JSON.stringify(required) || JSON.stringify(applied) !== JSON.stringify(required)) {
    throw new Error('Local migration files and database migration records do not match the required four migrations.');
  }
  if (snapshot.migrations.some((row) => !row.finished_at || row.rolled_back_at)) {
    throw new Error('At least one Prisma migration is incomplete or rolled back.');
  }
  return {
    identity: snapshot.identity,
    tablesVerified: FIRST_ADMIN_TABLES.length,
    existingTreasuryPermissions: permissions.size,
    migrationsApplied: applied,
    setupTablesEmpty: true,
  };
}

export async function readFirstAdminPreflight(client: {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: any[] }>;
}, expectedTreasury: Array<{ key: string; description: string }>, localMigrations: string[]) {
  const identity = (await client.query(
    'SELECT current_database() AS db, current_user AS role, current_schema() AS schema',
  )).rows[0];
  const tables = (await client.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE'`,
    ['public'],
  )).rows.map((row) => row.table_name);
  const counts = (await client.query(`
    SELECT
      (SELECT COUNT(*)::int FROM public."User") AS users,
      (SELECT COUNT(*)::int FROM public."Role") AS roles,
      (SELECT COUNT(*)::int FROM public."Department") AS departments,
      (SELECT COUNT(*)::int FROM public."RolePermission") AS role_permissions,
      (SELECT COUNT(*)::int FROM public."SystemSetting") AS settings,
      (SELECT COUNT(*)::int FROM public."ExpenseCategory") AS expense_categories,
      (SELECT COUNT(*)::int FROM public."Team") AS teams,
      (SELECT COUNT(*)::int FROM public."ChannelAccount") AS channel_accounts
  `)).rows[0];
  const permissions = (await client.query(
    'SELECT "key", "description" FROM public."Permission" ORDER BY "key"',
  )).rows;
  const migrations = (await client.query(
    'SELECT "migration_name", "finished_at", "rolled_back_at" FROM public."_prisma_migrations" ORDER BY "migration_name"',
  )).rows;
  const ignored = new Set(['Permission', '_prisma_migrations']);
  const tablesToCount = tables.filter((table) => !ignored.has(table));
  const populatedOtherTables = [];
  if (tablesToCount.length) {
    const union = tablesToCount.map((table) => {
      const identifier = `"${table.replace(/"/g, '""')}"`;
      const label = table.replace(/'/g, "''");
      return `SELECT '${label}' AS table_name, COUNT(*)::int AS row_count FROM public.${identifier}`;
    }).join(' UNION ALL ');
    const rows = (await client.query(union)).rows;
    populatedOtherTables.push(...rows.filter((row) => Number(row.row_count) > 0).map((row) => row.table_name));
  }
  return validateFirstAdminPreflight({ identity, tables, counts, permissions, migrations, populatedOtherTables }, expectedTreasury, localMigrations);
}

export function validateFirstAdminResult(result: {
  users: Array<{ email: string; fullName: string; status: string; roleName: string; departmentType: string; permissions: string[] }>;
  counts: Record<string, number>;
}, expected: { email: string; fullName: string; roleCount: number; departmentCount: number; settingCount: number; expenseCategoryCount: number; permissionKeys: string[]; rolePermissionCount: number }) {
  if (result.users.length !== 1) throw new Error('Post-seed verification expected exactly one user.');
  const admin = result.users[0];
  if (admin.email !== expected.email || admin.fullName !== expected.fullName || admin.status !== 'ACTIVE' ||
      admin.roleName !== 'Super Admin' || admin.departmentType !== 'MANAGEMENT') {
    throw new Error('Post-seed verification did not find the expected active Super Admin identity.');
  }
  const actualPermissions = [...admin.permissions].sort();
  const expectedPermissions = [...expected.permissionKeys].sort();
  if (JSON.stringify(actualPermissions) !== JSON.stringify(expectedPermissions)) {
    throw new Error('Super Admin role permissions do not match the source permission catalog.');
  }
  const expectedCounts = {
    users: 1,
    roles: expected.roleCount,
    departments: expected.departmentCount,
    settings: expected.settingCount,
    expense_categories: expected.expenseCategoryCount,
    permissions: expected.permissionKeys.length,
    role_permissions: expected.rolePermissionCount,
    teams: 0,
    channel_accounts: 0,
  };
  for (const [key, count] of Object.entries(expectedCounts)) {
    if (Number(result.counts[key]) !== count) throw new Error('Post-seed data count verification failed.');
  }
  return { verified: true, userCount: 1, permissions: actualPermissions.length, counts: result.counts };
}

function safeTransactionError(phase: string, error: any) {
  if (error?.safePhase) return error;
  const code = typeof error?.code === 'string' && /^[A-Z0-9]{4,5}$/.test(error.code) ? error.code : undefined;
  const diagnostic = `${error?.message ?? ''} ${error?.meta?.error ?? ''}`;
  const safeReason = code === 'P2028'
    ? (/timeout|expired|already closed|closed transaction/i.test(diagnostic)
      ? 'interactive_transaction_expired'
      : 'interactive_transaction_api_error')
    : undefined;
  const wrapped = new Error(`First-admin transaction failed during ${phase}.`);
  Object.defineProperties(wrapped, {
    safePhase: { value: phase, enumerable: false },
    safeReason: { value: safeReason, enumerable: false },
    code: { value: code, enumerable: false },
  });
  return wrapped;
}

function instrumentTransactionClient(client: any, setPhase: (phase: string) => void, prefix: string): any {
  const invoke = (target: any, key: PropertyKey, value: (...args: any[]) => any) => (...args: unknown[]) => {
    const phase = `${prefix}.${String(key)}`;
    setPhase(phase);
    try {
      const result = Reflect.apply(value, target, args);
      if (result && typeof result.then === 'function') {
        return result.catch((error: unknown) => { throw safeTransactionError(phase, error); });
      }
      return result;
    } catch (error) {
      throw safeTransactionError(phase, error);
    }
  };

  return new Proxy(client, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (typeof value === 'function') return invoke(target, key, value);
      if (!value || typeof value !== 'object') return value;
      return new Proxy(value, {
        get(delegate, method) {
          const operation = Reflect.get(delegate, method, delegate);
          return typeof operation === 'function' ? invoke(delegate, `${String(key)}.${String(method)}`, operation) : operation;
        },
      });
    },
  });
}

export async function runSeedTransaction(
  prisma: any,
  Prisma: any,
  seedBase: (opts: any) => Promise<void>,
  email: string,
  verify: (tx: any) => Promise<unknown>,
  checkBeforeSeed?: (tx: any) => Promise<void>,
) {
  let currentPhase = 'starting serializable transaction';
  try {
    return await prisma.$transaction(async (tx: any) => {
      const guardClient = instrumentTransactionClient(tx, (phase) => { currentPhase = phase; }, 'transactional-preflight');
      if (checkBeforeSeed) {
        currentPhase = 'transactional-preflight';
        try { await checkBeforeSeed(guardClient); }
        catch (error) { throw safeTransactionError(currentPhase, error); }
      }

      currentPhase = 'duplicate-user check';
      const duplicateClient = instrumentTransactionClient(tx, (phase) => { currentPhase = phase; }, 'duplicate-check');
      try {
        const existing = await duplicateClient.user.findUnique({ where: { email } });
        if (existing) throw new Error('A user with this email already exists; no seed was run.');
      } catch (error) { throw safeTransactionError(currentPhase, error); }

      currentPhase = 'seedBase';
      const seedClient = instrumentTransactionClient(tx, (phase) => { currentPhase = phase; }, 'seedBase');
      try { await seedBase({ client: seedClient }); }
      catch (error) { throw safeTransactionError(currentPhase, error); }

      currentPhase = 'post-seed verification';
      const verifyClient = instrumentTransactionClient(tx, (phase) => { currentPhase = phase; }, 'post-seed-verification');
      try {
        const result = await verify(verifyClient);
        currentPhase = 'transaction commit';
        return result;
      } catch (error) { throw safeTransactionError(currentPhase, error); }
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 10_000,
      timeout: 120_000,
    });
  } catch (error) {
    throw safeTransactionError(currentPhase, error);
  }
}
