import bcrypt from 'bcryptjs';
import { config } from '../common/config.js';
import { assertSuperAdminPassword } from '../common/security-config.js';
import { prisma, Prisma } from '../common/prisma.js';
import { SETTING_DEFAULTS } from '../common/settings.js';
import { ALL_KEYS, DEFAULT_ROLES, PERMISSIONS, ROLE_DEPARTMENT } from '../modules/rbac/permissions.js';

export const DEPARTMENTS = [
  ['MANAGEMENT', 'Management'], ['SALES', 'Sales'], ['TREASURY_ACCOUNTING', 'Treasury & Accounting'],
  ['OPERATIONS', 'Operations'], ['TRANSLATION', 'Translation'], ['ADS', 'Advertising'],
] as const;
export const EXPENSE_CATEGORIES = ['Salaries', 'Rent', 'Utilities', 'Advertising', 'Government fees', 'Other'] as const;

type SeedClient = typeof prisma | Prisma.TransactionClient;

/** Idempotent. Safe to run on every deploy: never overwrites edited roles of existing deployments' custom setup except adding missing system data. */
export async function seedBase(opts: { rounds?: number; client?: Prisma.TransactionClient } = {}) {
  const db: SeedClient = opts.client ?? prisma;
  assertSuperAdminPassword(config.NODE_ENV, config.SUPER_ADMIN_PASSWORD);
  for (const [type, name] of DEPARTMENTS) await db.department.upsert({ where: { type }, update: {}, create: { type, name } });
  for (const key of ALL_KEYS) await db.permission.upsert({ where: { key }, update: { description: PERMISSIONS[key] }, create: { key, description: PERMISSIONS[key] } });
  const perms = await db.permission.findMany();
  const byKey = new Map(perms.map((p) => [p.key, p.id]));
  for (const [name, def] of Object.entries(DEFAULT_ROLES)) {
    const existing = await db.role.findUnique({ where: { name } });
    const role = existing ?? (await db.role.create({ data: { name, description: def.description, isSystem: true } }));
    if (!existing || name === 'Super Admin') {
      await db.rolePermission.deleteMany({ where: { roleId: role.id } });
      await db.rolePermission.createMany({ data: def.permissions.map((k) => ({ roleId: role.id, permissionId: byKey.get(k)! })) });
    }
  }
  for (const [key, d] of Object.entries(SETTING_DEFAULTS)) await db.systemSetting.upsert({ where: { key }, update: {}, create: { key, value: d.value as any, description: d.description } });
  const adminRole = await db.role.findUniqueOrThrow({ where: { name: 'Super Admin' } });
  const mgmt = await db.department.findUniqueOrThrow({ where: { type: 'MANAGEMENT' } });
  const email = config.SUPER_ADMIN_EMAIL.toLowerCase();
  if (!(await db.user.findUnique({ where: { email } }))) {
    await db.user.create({ data: { email, fullName: 'Afandy Admin', passwordHash: await bcrypt.hash(config.SUPER_ADMIN_PASSWORD, opts.rounds ?? config.BCRYPT_ROUNDS), status: 'ACTIVE', roleId: adminRole.id, departmentId: mgmt.id } });
  }
  for (const n of EXPENSE_CATEGORIES) await db.expenseCategory.upsert({ where: { name: n }, update: {}, create: { name: n } });
}

/** Development demo data (never loaded in production). */
export async function seedDemo() {
  if (config.isProd) throw new Error('Refusing to seed demo data in production');
  const pw = await bcrypt.hash('Demo12345', config.BCRYPT_ROUNDS);
  const dep = Object.fromEntries((await prisma.department.findMany()).map((d) => [d.type, d.id]));
  const role = Object.fromEntries((await prisma.role.findMany()).map((r) => [r.name, r.id]));
  const mk = async (email: string, fullName: string, roleName: string, teamId?: string, leader = false) =>
    prisma.user.upsert({ where: { email }, update: {}, create: { email, fullName, passwordHash: pw, status: 'ACTIVE', roleId: role[roleName], departmentId: dep[ROLE_DEPARTMENT[roleName]], teamId, isTeamLeader: leader } });
  const teamA = (await prisma.team.findFirst({ where: { name: 'Afandy Sales — Page A' } })) ?? (await prisma.team.create({ data: { name: 'Afandy Sales — Page A', departmentId: dep.SALES } }));
  const teamB = (await prisma.team.findFirst({ where: { name: 'Afandy Sales — Page B' } })) ?? (await prisma.team.create({ data: { name: 'Afandy Sales — Page B', departmentId: dep.SALES } }));
  const opsTeam = (await prisma.team.findFirst({ where: { name: 'Operations' } })) ?? (await prisma.team.create({ data: { name: 'Operations', departmentId: dep.OPERATIONS } }));
  const la = await mk('leader.a@demo.test', 'Leader A', 'Sales Team Leader', teamA.id, true);
  const lb = await mk('leader.b@demo.test', 'Leader B', 'Sales Team Leader', teamB.id, true);
  await prisma.team.update({ where: { id: teamA.id }, data: { leaderId: la.id } });
  await prisma.team.update({ where: { id: teamB.id }, data: { leaderId: lb.id } });
  await mk('agent.a1@demo.test', 'Agent A1', 'Sales Agent', teamA.id); await mk('agent.a2@demo.test', 'Agent A2', 'Sales Agent', teamA.id);
  await mk('agent.b1@demo.test', 'Agent B1', 'Sales Agent', teamB.id);
  await mk('treasury@demo.test', 'Treasury Employee', 'Treasury Employee'); await mk('accountant@demo.test', 'Accountant', 'Accountant');
  await mk('ops.leader@demo.test', 'Operations Leader', 'Operations Leader', opsTeam.id, true); await mk('ops1@demo.test', 'Operations 1', 'Operations Agent', opsTeam.id);
  await mk('ads@demo.test', 'Ads Employee', 'Ads Employee');
  for (const [ch, name, ext, team] of [['MESSENGER', 'Afandy Travel — Page A', 'PAGE_A', teamA], ['MESSENGER', 'Afandy Travel — Page B', 'PAGE_B', teamB], ['WHATSAPP', 'Afandy WhatsApp A', 'WA_A', teamA]] as const)
    await prisma.channelAccount.upsert({ where: { channel_externalId: { channel: ch, externalId: ext } }, update: {}, create: { channel: ch, displayName: name, externalId: ext, teamId: team.id } });
}
