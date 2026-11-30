#!/usr/bin/env node
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import console from 'node:console';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { StringDecoder } from 'node:string_decoder';
import readline from 'node:readline/promises';
import process, { stdin, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_PACKAGE = path.join(PROJECT_ROOT, 'apps/api/package.json');
const SCOPE_CONFIRMATION = 'NEON-TEST-PRODUCTION';
const SEED_CONFIRMATION = 'RUN-SEED-ON-NEON-PRODUCTION';
const REQUIRED_ENV = [
  'DATABASE_URL', 'NODE_ENV', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET',
  'ENCRYPTION_KEY', 'PHONE_HASH_PEPPER', 'SUPER_ADMIN_EMAIL', 'SUPER_ADMIN_PASSWORD',
  'META_MODE', 'META_APP_ID', 'META_APP_SECRET', 'META_VERIFY_TOKEN',
  'WHATSAPP_VERIFY_TOKEN', 'META_WEBHOOK_URL', 'SOCKET_IO_ENABLED',
  'WEBHOOK_PROCESSING_MODE', 'BCRYPT_ROUNDS', 'DOTENV_CONFIG_PATH',
];

function safeError(error) {
  const name = error?.name && /^[A-Za-z][A-Za-z0-9]{0,60}$/.test(error.name) ? error.name : 'Error';
  const code = error?.code && /^[A-Z0-9]{4,5}$/.test(error.code) ? ` (code ${error.code})` : '';
  const phase = typeof error?.safePhase === 'string' && /^[A-Za-z0-9._ -]{1,80}$/.test(error.safePhase)
    ? ` during ${error.safePhase}`
    : '';
  const reason = ['interactive_transaction_expired', 'interactive_transaction_api_error'].includes(error?.safeReason)
    ? `; reason ${error.safeReason}`
    : '';
  return `${name}${code}${phase}${reason}`;
}

function askLine(prompt) {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  return rl.question(prompt).finally(() => rl.close());
}

function askHidden(prompt) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    return Promise.reject(new Error('Hidden input requires an interactive terminal; refusing to read a secret from a pipe.'));
  }
  stdout.write(prompt);
  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder('utf8');
    let value = '';
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      stdin.removeListener('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      if (error) {
        value = '';
        reject(error);
      } else {
        resolve(value);
      }
    };
    const onData = (chunk) => {
      let text = decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      text = text.replaceAll(String.fromCharCode(27) + '[200~', '').replaceAll(String.fromCharCode(27) + '[201~', '');
      for (const character of text) {
        if (character === '\u0003') return finish(new Error('Hidden input cancelled.'));
        if (character === '\r' || character === '\n') return finish();
        if (character === '\u0008' || character === '\u007f') {
          value = Array.from(value).slice(0, -1).join('');
          continue;
        }
        if (character >= ' ' && character !== '\u007f') value += character;
      }
    };
    try {
      stdin.setRawMode(true);
      stdin.resume();
      stdin.on('data', onData);
    } catch (error) {
      finish(error);
    }
  });
}

function readLocalMigrations() {
  const migrationsPath = path.join(PROJECT_ROOT, 'apps/api/prisma/migrations');
  return fs.readdirSync(migrationsPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function readTreasuryPermissions(permissionMap) {
  const migrationPath = path.join(
    PROJECT_ROOT,
    'apps/api/prisma/migrations/20261119000000_treasury_payments/migration.sql',
  );
  const migration = fs.readFileSync(migrationPath, 'utf8');
  const rows = [...migration.matchAll(
    /\(md5\(random\(\)::text\s*\|\|\s*clock_timestamp\(\)::text\),\s*'([^']+)',\s*'([^']*)'\)/g,
  )].map((match) => ({ key: match[1], description: match[2] }));
  if (rows.length !== 8 || new Set(rows.map((row) => row.key)).size !== 8 ||
      rows.some((row) => permissionMap[row.key] !== row.description)) {
    throw new Error('Treasury permission baseline differs from the checked-in migration/catalog.');
  }
  return rows;
}

async function main() {
  if (process.platform === 'win32' && typeof process.geteuid !== 'function') {
    Object.defineProperty(process, 'geteuid', { configurable: true, value: () => process.pid });
  }
  const require = createRequire(API_PACKAGE);
  const tsxApiUrl = pathToFileURL(require.resolve('tsx/esm/api')).href;
  const { tsImport } = await import(tsxApiUrl);
  const setupCore = await tsImport(
    pathToFileURL(path.join(PROJECT_ROOT, 'apps/api/src/seed/first-admin-tool.ts')).href,
    import.meta.url,
  );
  const {
    inspectFirstAdminPassword,
    readFirstAdminPreflight,
    runSeedTransaction,
  validateFirstAdminPreflight,
    validateFirstAdminResult,
    validateNeonConnectionString,
  } = setupCore;

  if (!stdin.isTTY || !stdout.isTTY) throw new Error('This tool requires an interactive terminal.');
  const rootReal = fs.realpathSync(PROJECT_ROOT);
  if (!fs.existsSync(API_PACKAGE)) throw new Error('API workspace package is missing.');

  console.log('Use Neon Connect for the intended test project and production branch. The database query can verify database, role, schema, host, migrations, and table state; Neon project/branch selection must be confirmed by you in the Neon Console.');
  const projectLabel = (await askLine('Neon project name/ID you verified in Neon Console: ')).trim();
  const branch = (await askLine('Verified Neon branch name (must be production): ')).trim();
  if (!projectLabel || branch !== 'production') throw new Error('Project/branch confirmation is incomplete or branch is not production.');
  const scope = await askLine(`After verifying project and branch, type exactly ${SCOPE_CONFIRMATION}: `);
  if (scope !== SCOPE_CONFIRMATION) throw new Error('Neon project/branch confirmation did not match.');
  const expectedHost = (await askLine('Expected Neon endpoint hostname from Neon Connect: ')).trim().toLowerCase();
  if (!expectedHost.endsWith('.neon.tech')) throw new Error('Expected endpoint must be a Neon hostname.');

  let connectionString = '';
  let parsedConnection;
  let adminPassword = '';
  try {
  connectionString = await askHidden('Paste Neon DATABASE_URL (hidden): ');
  parsedConnection = validateNeonConnectionString(connectionString, expectedHost);
  const { Client } = require('pg');
  const dbClient = new Client({ connectionString });
  let preflight;
  let treasuryPermissions;
  let localMigrations;
  try {
    await dbClient.connect();
    const permissionsModule = await tsImport(pathToFileURL(path.join(rootReal, 'apps/api/src/modules/rbac/permissions.ts')).href, import.meta.url);
    treasuryPermissions = readTreasuryPermissions(permissionsModule.PERMISSIONS);
    localMigrations = readLocalMigrations();
    preflight = await readFirstAdminPreflight(dbClient, treasuryPermissions, localMigrations);
  } finally {
    await dbClient.end().catch(() => {});
  }
  if (parsedConnection.parsed.hostname.toLowerCase() !== expectedHost) throw new Error('Connection hostname changed after validation.');

  console.log('\nREAD-ONLY PREFLIGHT PASSED');
  console.log(JSON.stringify({
    neonProject: projectLabel,
    neonBranch: branch,
    projectBranch: 'operator-confirmed in Neon Console; not independently discoverable from PostgreSQL credentials',
    host: expectedHost,
    identity: preflight.identity,
    tablesVerified: preflight.tablesVerified,
    setupTablesEmpty: preflight.setupTablesEmpty,
    existingTreasuryPermissions: preflight.existingTreasuryPermissions,
    migrationsApplied: preflight.migrationsApplied,
    seedWillUse: 'seedBase() inside one serializable transaction',
  }, null, 2));
  console.log('\nReview the identity and empty-state report above before continuing.');
  const seedConfirmation = await askLine(`To authorize the database write, type exactly ${SEED_CONFIRMATION}: `);
  if (seedConfirmation !== SEED_CONFIRMATION) throw new Error('Seed authorization was not provided; no data was written.');

  const email = (await askLine('Super Admin email: ')).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email === 'admin@example.com') {
    throw new Error('A non-default valid Super Admin email is required.');
  }
  adminPassword = await askHidden('Super Admin password (hidden): ');
  const checks = inspectFirstAdminPassword(adminPassword);
  if (Object.values(checks).some((passed) => !passed)) {
    adminPassword = '';
    throw new Error('Super Admin password policy failed; value omitted.');
  }

  const envBackup = new Map(REQUIRED_ENV.map((name) => [name, process.env[name]]));
  const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-first-admin-'));
  let prisma;
  try {
    process.chdir(tempCwd);
    process.env.DOTENV_CONFIG_PATH = path.join(tempCwd, 'no-local-env');
    process.env.DATABASE_URL = connectionString;
    process.env.NODE_ENV = 'test';
    process.env.SUPER_ADMIN_EMAIL = email;
    process.env.SUPER_ADMIN_PASSWORD = adminPassword;
    process.env.JWT_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
    process.env.JWT_REFRESH_SECRET = crypto.randomBytes(32).toString('hex');
    process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
    process.env.PHONE_HASH_PEPPER = crypto.randomBytes(32).toString('hex');
    process.env.META_MODE = 'mock';
    process.env.META_APP_ID = '';
    process.env.META_APP_SECRET = '';
    process.env.META_VERIFY_TOKEN = '';
    process.env.WHATSAPP_VERIFY_TOKEN = '';
    process.env.META_WEBHOOK_URL = '';
    process.env.SOCKET_IO_ENABLED = 'true';
    process.env.WEBHOOK_PROCESSING_MODE = 'queued';
    process.env.BCRYPT_ROUNDS = '12';

    const [{ seedBase, DEPARTMENTS, EXPENSE_CATEGORIES }, { SETTING_DEFAULTS }, { ALL_KEYS, DEFAULT_ROLES }, prismaModule] = await Promise.all([
      tsImport(pathToFileURL(path.join(rootReal, 'apps/api/src/seed/base.ts')).href, import.meta.url),
      tsImport(pathToFileURL(path.join(rootReal, 'apps/api/src/common/settings.ts')).href, import.meta.url),
      tsImport(pathToFileURL(path.join(rootReal, 'apps/api/src/modules/rbac/permissions.ts')).href, import.meta.url),
      tsImport(pathToFileURL(path.join(rootReal, 'apps/api/src/common/prisma.ts')).href, import.meta.url),
    ]);
    prisma = prismaModule.prisma;
    const verifyInsideTransaction = async (tx) => {
      const users = await tx.user.findMany({
        where: { email },
        select: {
          email: true, fullName: true, status: true,
          role: { select: { name: true, permissions: { select: { permission: { select: { key: true } } } } } },
          department: { select: { type: true } },
        },
      });
      const [userCount, roleCount, departmentCount, settingsCount, categoryCount, permissionCount, rolePermissionCount] = await Promise.all([
        tx.user.count(), tx.role.count(), tx.department.count(), tx.systemSetting.count(),
        tx.expenseCategory.count(), tx.permission.count(), tx.rolePermission.count(),
      ]);
      const [teamCount, channelAccountCount] = await Promise.all([tx.team.count(), tx.channelAccount.count()]);
      return validateFirstAdminResult({
        users: users.map((user) => ({
          email: user.email,
          fullName: user.fullName,
          status: user.status,
          roleName: user.role.name,
          departmentType: user.department.type,
          permissions: user.role.permissions.map((item) => item.permission.key),
        })),
        counts: {
          users: userCount, roles: roleCount, departments: departmentCount,
          settings: settingsCount, expense_categories: categoryCount,
          permissions: permissionCount, role_permissions: rolePermissionCount,
          teams: teamCount, channel_accounts: channelAccountCount,
        },
      }, {
        email,
        fullName: 'Afandy Admin',
        roleCount: Object.keys(DEFAULT_ROLES).length,
        departmentCount: DEPARTMENTS.length,
        settingCount: Object.keys(SETTING_DEFAULTS).length,
        expenseCategoryCount: EXPENSE_CATEGORIES.length,
        permissionKeys: ALL_KEYS,
        rolePermissionCount: Object.values(DEFAULT_ROLES).reduce((sum, role) => sum + role.permissions.length, 0),
      });
    };
    const checkBeforeSeedInsideTransaction = async (tx) => {
      const [identityRows, tableRows, countRows, permissionRows, migrationRows] = await Promise.all([
        tx.$queryRaw`SELECT current_database() AS db, current_user AS role, current_schema() AS schema`,
        tx.$queryRaw`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
        Promise.all([
          tx.user.count(), tx.role.count(), tx.department.count(), tx.rolePermission.count(),
          tx.systemSetting.count(), tx.expenseCategory.count(), tx.team.count(), tx.channelAccount.count(),
        ]),
        tx.permission.findMany({ select: { key: true, description: true } }),
        tx.$queryRaw`SELECT "migration_name", "finished_at", "rolled_back_at" FROM public."_prisma_migrations" ORDER BY "migration_name"`,
      ]);
      const tables = tableRows.map((row) => row.table_name);
      const tableNamesToCount = tables.filter((table) => !['Permission', '_prisma_migrations'].includes(table));
      let populatedOtherTables = [];
      if (tableNamesToCount.length) {
        const countSql = tableNamesToCount.map((table) => {
          const identifier = `"${table.replace(/"/g, '""')}"`;
          const label = table.replace(/'/g, "''");
          return `SELECT '${label}' AS table_name, COUNT(*)::int AS row_count FROM public.${identifier}`;
        }).join(' UNION ALL ');
        const tableCounts = await tx.$queryRawUnsafe(countSql);
        populatedOtherTables = tableCounts.filter((row) => Number(row.row_count) > 0).map((row) => row.table_name);
      }
      validateFirstAdminPreflight({
        identity: identityRows[0],
        tables,
        counts: {
          users: countRows[0], roles: countRows[1], departments: countRows[2],
          role_permissions: countRows[3], settings: countRows[4], expense_categories: countRows[5],
          teams: countRows[6], channel_accounts: countRows[7],
        },
        permissions: permissionRows,
        migrations: migrationRows,
        populatedOtherTables,
      }, treasuryPermissions, localMigrations);
    };
    const verified = await runSeedTransaction(
      prisma,
      prismaModule.Prisma,
      seedBase,
      email,
      verifyInsideTransaction,
      checkBeforeSeedInsideTransaction,
    );
    console.log('FIRST SUPER ADMIN CREATED AND VERIFIED');
    console.log(JSON.stringify(verified, null, 2));
  } finally {
    if (prisma) await prisma.$disconnect().catch(() => {});
    for (const name of REQUIRED_ENV) {
      const oldValue = envBackup.get(name);
      if (oldValue === undefined) delete process.env[name];
      else process.env[name] = oldValue;
    }
    process.chdir(rootReal);
    fs.rmSync(tempCwd, { recursive: true, force: true });
    adminPassword = '';
  }
  } finally {
    adminPassword = '';
    connectionString = '';
    if (parsedConnection) {
      parsedConnection.parsed.username = '';
      parsedConnection.parsed.password = '';
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`First Super Admin tool stopped safely (${safeError(error)}). No secret values or error messages were printed.`);
    process.exitCode = 1;
  });
}
