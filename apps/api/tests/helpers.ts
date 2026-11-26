import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { config } from '../src/common/config.js';
import { prisma } from '../src/common/prisma.js';
import { drainQueue } from '../src/common/queue.js';
import { clearSettingsCache } from '../src/common/settings.js';
import { MockProvider } from '../src/modules/channels/providers.js';
import { seedBase } from '../src/seed/base.js';
import { ROLE_DEPARTMENT } from '../src/modules/rbac/permissions.js';
import { outbox } from '../src/common/mailer.js';

export const app = createApp();
export const api = () => request(app);
export const PASSWORD = 'Passw0rd123';

function assertIsolatedTestDatabase() {
  const testDatabaseUrl = process.env.TEST_DATABASE_URL;
  if (!config.isTest || !testDatabaseUrl || config.DATABASE_URL !== testDatabaseUrl) {
    throw new Error('Refusing resetDb(): configure TEST_DATABASE_URL to exactly match DATABASE_URL in test mode.');
  }
  let databaseName = '';
  try { databaseName = decodeURIComponent(new URL(testDatabaseUrl).pathname.replace(/^\//, '')); } catch {
    throw new Error('Refusing resetDb(): TEST_DATABASE_URL is not a valid database URL.');
  }
  if (!/(?:^|[_-])test$/i.test(databaseName)) {
    throw new Error('Refusing resetDb(): the isolated test database name must end in _test or -test.');
  }
}

export async function resetDb() {
  // This helper truncates every public table; fail closed unless an explicitly
  // named, separately configured test database is selected.
  assertIsolatedTestDatabase();
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT LIKE '\_prisma%'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(',')} RESTART IDENTITY CASCADE`);
  clearSettingsCache(); MockProvider.sent.length = 0; MockProvider.failNext = null; outbox.length = 0;
  await seedBase({ rounds: 4 });
}
export async function dept(type: string) { return prisma.department.findUniqueOrThrow({ where: { type: type as any } }); }
export async function role(name: string) { return prisma.role.findUniqueOrThrow({ where: { name } }); }

let n = 0;
export async function mkUser(roleName: string, opts: { teamId?: string | null; leader?: boolean; presence?: 'ONLINE' | 'OFFLINE'; name?: string } = {}) {
  n++;
  const d = await dept(ROLE_DEPARTMENT[roleName]); const r = await role(roleName);
  return prisma.user.create({
    data: { email: `u${n}_${Date.now()}@t.test`, fullName: opts.name ?? `${roleName} ${n}`, passwordHash: await bcrypt.hash(PASSWORD, 4), status: 'ACTIVE', roleId: r.id, departmentId: d.id, teamId: opts.teamId ?? null, isTeamLeader: !!opts.leader, presence: opts.presence ?? 'OFFLINE' },
  });
}
export async function mkTeam(name: string, deptType = 'SALES', strategy: 'MANUAL' | 'ROUND_ROBIN' | 'LEAST_LOADED' = 'ROUND_ROBIN') {
  return prisma.team.create({ data: { name, departmentId: (await dept(deptType)).id, strategy } });
}
export async function mkSalesTeam(name: string, agents = 2) {
  const team = await mkTeam(name);
  const leader = await mkUser('Sales Team Leader', { teamId: team.id, leader: true, name: `${name} leader` });
  await prisma.team.update({ where: { id: team.id }, data: { leaderId: leader.id } });
  const agentRows = [];
  for (let i = 1; i <= agents; i++) agentRows.push(await mkUser('Sales Agent', { teamId: team.id, presence: 'ONLINE', name: `${name} agent ${i}` }));
  return { team, leader, agents: agentRows };
}
export async function mkChannel(teamId: string, channel: 'WHATSAPP' | 'MESSENGER', externalId: string) {
  return prisma.channelAccount.create({ data: { channel, displayName: externalId, externalId, teamId } });
}
export async function tokenFor(email: string, password = PASSWORD) {
  const r = await api().post('/api/auth/login').send({ email, password });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data.accessToken as string;
}
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
export async function as(user: { email: string }) { const t = await tokenFor(user.email); return { t, h: auth(t) }; }
export const SUPER = () => ({ email: process.env.SUPER_ADMIN_EMAIL ?? 'admin@example.com' });
export const superToken = () => tokenFor(process.env.SUPER_ADMIN_EMAIL ?? 'admin@example.com', process.env.SUPER_ADMIN_PASSWORD ?? 'ChangeMe123!');

// ---- Meta payload builders + signing ----
export const sign = (body: string) => 'sha256=' + crypto.createHmac('sha256', process.env.META_APP_SECRET ?? 'test-meta-app-secret').update(body).digest('hex');
export async function postWebhook(provider: 'whatsapp' | 'messenger', payload: unknown, opts: { badSig?: boolean } = {}) {
  const raw = JSON.stringify(payload);
  const path = provider === 'whatsapp' ? '/api/webhooks/meta/whatsapp' : `/webhooks/${provider}`;
  const r = await api().post(path).set('Content-Type', 'application/json').set('X-Hub-Signature-256', opts.badSig ? 'sha256=deadbeef' : sign(raw)).send(raw);
  await drainQueue();
  return r;
}
export const waText = (phoneNumberId: string, from: string, id: string, text: string, name = 'Customer', ts = Math.floor(Date.now() / 1000)) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId, display_phone_number: '15550000' }, contacts: [{ profile: { name }, wa_id: from }], messages: [{ from, id, timestamp: String(ts), type: 'text', text: { body: text } }] } }] }],
});
export const waStatus = (phoneNumberId: string, id: string, status: string) => ({
  object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneNumberId }, statuses: [{ id, status, recipient_id: '1' }] } }] }],
});
export const fbText = (pageId: string, psid: string, mid: string, text: string) => ({
  object: 'page', entry: [{ id: pageId, time: Date.now(), messaging: [{ sender: { id: psid }, recipient: { id: pageId }, timestamp: Date.now(), message: { mid, text } }] }],
});
/** Walk any JSON and collect strings that look like a full, unmasked phone number. */
export function findRawPhones(json: unknown, raw: string[]): string[] {
  const hay = JSON.stringify(json);
  return raw.filter((p) => hay.includes(p));
}
