import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/common/prisma.js';
import { ALL_KEYS } from '../src/modules/rbac/permissions.js';
import { api, as, auth, mkSalesTeam, mkUser, resetDb, role, superToken } from './helpers.js';

beforeEach(resetDb);

describe('roles', () => {
  it('seeds the default roles with the catalog; Super Admin has everything', async () => {
    const admin = await superToken();
    const roles = (await api().get('/api/rbac/roles').set(auth(admin))).body.data;
    expect(roles.map((r: any) => r.name)).toEqual(expect.arrayContaining(['Super Admin', 'Sales Team Leader', 'Sales Agent', 'Treasury Employee', 'Operations Leader']));
    expect(roles.find((r: any) => r.name === 'Super Admin').permissions.length).toBe(ALL_KEYS.length);
  });
  it('admin creates a new position (custom role), clones one, and several users can share it', async () => {
    const admin = auth(await superToken());
    const base = await role('Sales Agent');
    const r = await api().post('/api/rbac/roles').set(admin).send({ name: 'Senior Sales', cloneFromRoleId: base.id, permissions: ['customer.read.team'] });
    expect(r.status).toBe(201); expect(r.body.data.permissions).toEqual(expect.arrayContaining(['conversation.reply', 'customer.read.team']));
    const a = await prisma.user.create({ data: { email: 's1@t.test', fullName: 'S1', status: 'ACTIVE', roleId: r.body.data.id, departmentId: (await prisma.department.findUniqueOrThrow({ where: { type: 'SALES' } })).id } });
    const b = await prisma.user.create({ data: { email: 's2@t.test', fullName: 'S2', status: 'ACTIVE', roleId: r.body.data.id, departmentId: a.departmentId } });
    expect((await api().get('/api/rbac/roles').set(admin)).body.data.find((x: any) => x.id === r.body.data.id).userCount).toBe(2);
    expect(a.id).not.toBe(b.id);
  });
  it('editing a role changes access immediately; unknown keys are rejected; system roles cannot be deleted', async () => {
    const admin = auth(await superToken()); const A = await mkSalesTeam('A', 1); const agent = A.agents[0]; const { h } = await as(agent);
    const agentRole = await role('Sales Agent');
    expect((await api().get('/api/leads').set(h)).status).toBe(200);
    const keys = (await api().get('/api/rbac/roles').set(admin)).body.data.find((r: any) => r.id === agentRole.id).permissions.filter((k: string) => k !== 'lead.read.own');
    expect((await api().put(`/api/rbac/roles/${agentRole.id}`).set(admin).send({ permissions: keys })).status).toBe(200);
    expect((await api().get('/api/leads').set(h)).status).toBe(403);
    expect((await api().put(`/api/rbac/roles/${agentRole.id}`).set(admin).send({ permissions: ['not.a.key'] })).status).toBe(400);
    expect((await api().delete(`/api/rbac/roles/${agentRole.id}`).set(admin)).status).toBe(400);
  });
  it('only users with role.manage can manage roles; leaders cannot', async () => {
    const A = await mkSalesTeam('A', 1); const lh = (await as(A.leader)).h;
    expect((await api().post('/api/rbac/roles').set(lh).send({ name: 'Hack', permissions: ['role.manage'] })).status).toBe(403);
    expect((await api().put(`/api/rbac/users/${A.agents[0].id}/permissions/customer.export`).set(lh).send({ effect: 'ALLOW' })).status).toBe(403);
  });
  it('shows the effective permissions of a user including overrides', async () => {
    const admin = auth(await superToken()); const A = await mkSalesTeam('A', 1); const u = A.agents[0];
    await api().put(`/api/rbac/users/${u.id}/permissions/customer.export`).set(admin).send({ effect: 'ALLOW' });
    await api().put(`/api/rbac/users/${u.id}/permissions/conversation.reply`).set(admin).send({ effect: 'DENY' });
    const e = (await api().get(`/api/rbac/users/${u.id}/permissions`).set(admin)).body.data;
    expect(e.effective).toContain('customer.export'); expect(e.effective).not.toContain('conversation.reply'); expect(e.overrides.length).toBe(2);
  });
  it('an expired override is ignored', async () => {
    const admin = auth(await superToken()); const A = await mkSalesTeam('A', 1); const u = A.agents[0];
    await api().put(`/api/rbac/users/${u.id}/permissions/customer.export`).set(admin).send({ effect: 'ALLOW', expiresAt: new Date(Date.now() + 1000).toISOString() });
    await prisma.userPermissionOverride.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await api().get(`/api/rbac/users/${u.id}/permissions`).set(admin)).body.data.effective).not.toContain('customer.export');
  });
});

describe('channels admin', () => {
  it('creates a channel mapped to a team without ever returning the token; token is encrypted at rest', async () => {
    const admin = auth(await superToken()); const A = await mkSalesTeam('A', 1);
    const r = await api().post('/api/channels').set(admin).send({ channel: 'MESSENGER', displayName: 'Page X', externalId: 'PAGE_X', accessToken: 'EAAB-secret-token', teamId: A.team.id });
    expect(r.status).toBe(201); expect(JSON.stringify(r.body)).not.toContain('EAAB'); expect(r.body.data.hasToken).toBe(true);
    const row = await prisma.channelAccount.findFirstOrThrow(); expect(row.accessTokenEncrypted).not.toContain('EAAB');
    expect((await api().post('/api/channels').set(admin).send({ channel: 'MESSENGER', displayName: 'Dup', externalId: 'PAGE_X', teamId: A.team.id })).status).toBe(409);
  });
  it('only admins manage channels', async () => {
    const A = await mkSalesTeam('A', 1);
    expect((await api().get('/api/channels').set((await as(A.leader)).h)).status).toBe(403);
    expect((await api().get('/api/channels')).status).toBe(401);
  });
});

describe('authorization matrix (every protected route rejects anonymous + wrong role)', () => {
  const routes: Array<[string, string]> = [
    ['get', '/api/conversations'], ['get', '/api/leads'], ['get', '/api/customers'], ['get', '/api/files'], ['get', '/api/tasks'],
    ['get', '/api/users'], ['get', '/api/teams'], ['get', '/api/rbac/roles'], ['get', '/api/channels'], ['get', '/api/audit'], ['get', '/api/settings'],
    ['post', '/api/reassignment/execute'], ['get', '/api/presence/team'], ['get', '/api/help-requests'], ['get', '/api/notifications'],
  ];
  it('anonymous → 401 everywhere', async () => {
    for (const [m, p] of routes) expect(((await (api() as any)[m](p)).status), `${m} ${p}`).toBe(401);
  });
  it('an Ads employee (no sales/admin permissions) is forbidden from sensitive routes', async () => {
    const ads = await as(await mkUser('Ads Employee'));
    for (const [m, p] of routes.filter(([, p]) => !['/api/notifications', '/api/teams', '/api/users', '/api/tasks'].includes(p)))
      expect([403, 404], `${m} ${p}`).toContain((await (api() as any)[m](p).set(ads.h).send({})).status);
  });
  it('audit log & settings are admin only', async () => {
    const A = await mkSalesTeam('A', 1); const lh = (await as(A.leader)).h;
    expect((await api().get('/api/audit').set(lh)).status).toBe(403); expect((await api().put('/api/settings/treasury_review_hours').set(lh).send({ value: 1 })).status).toBe(403);
    const admin = auth(await superToken());
    expect((await api().put('/api/settings/treasury_review_hours').set(admin).send({ value: 6 })).status).toBe(200);
    expect((await api().get('/api/audit').query({ action: 'settings' }).set(admin)).body.data.length).toBe(1);
  });
});
