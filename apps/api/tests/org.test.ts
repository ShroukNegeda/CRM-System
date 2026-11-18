import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/common/prisma.js';
import { api, as, auth, dept, mkSalesTeam, mkTeam, mkUser, resetDb, role, superToken } from './helpers.js';

beforeEach(resetDb);

describe('teams', () => {
  it('Super Admin creates teams in any department; team count is unlimited', async () => {
    const admin = await superToken();
    for (let i = 0; i < 5; i++) {
      const r = await api().post('/api/teams').set(auth(admin)).send({ name: `Sales ${i}`, departmentId: (await dept('SALES')).id });
      expect(r.status).toBe(201);
    }
    expect((await api().get('/api/teams').set(auth(admin))).body.data.length).toBe(5);
  });
  it('a Team Leader can create a team only inside his own department', async () => {
    const { leader } = await mkSalesTeam('A');
    const { h } = await as(leader);
    expect((await api().post('/api/teams').set(h).send({ name: 'Another sales team' })).status).toBe(201);
    const bad = await api().post('/api/teams').set(h).send({ name: 'Ops team', departmentId: (await dept('OPERATIONS')).id });
    expect(bad.status).toBe(403);
  });
  it('a leader only sees his own team; cannot edit another team', async () => {
    const A = await mkSalesTeam('A'); const B = await mkSalesTeam('B');
    const { h } = await as(A.leader);
    const list = await api().get('/api/teams').set(h);
    expect(list.body.data.map((t: any) => t.id)).toEqual([A.team.id]);
    expect((await api().patch(`/api/teams/${B.team.id}`).set(h).send({ name: 'hack' })).status).toBe(404);
    expect((await api().get(`/api/teams/${B.team.id}`).set(h)).status).toBe(404);
  });
  it('assigning a leader replaces the previous one and keeps one leader per team', async () => {
    const admin = await superToken(); const { team, leader, agents } = await mkSalesTeam('A');
    const r = await api().post(`/api/teams/${team.id}/leader`).set(auth(admin)).send({ userId: agents[0].id });
    expect(r.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: leader.id } })).isTeamLeader).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: agents[0].id } })).isTeamLeader).toBe(true);
  });
  it('a team with history cannot be deleted, only deactivated', async () => {
    const admin = await superToken(); const { team } = await mkSalesTeam('A');
    expect((await api().delete(`/api/teams/${team.id}`).set(auth(admin))).status).toBe(409);
    expect((await api().patch(`/api/teams/${team.id}`).set(auth(admin)).send({ isActive: false })).status).toBe(200);
    const empty = await mkTeam('Empty');
    expect((await api().delete(`/api/teams/${empty.id}`).set(auth(admin))).status).toBe(204);
  });
});

describe('users — leader limits', () => {
  it('a leader creates accounts for his OWN team only', async () => {
    const A = await mkSalesTeam('A'); const B = await mkSalesTeam('B');
    const { h } = await as(A.leader);
    const agentRole = (await role('Sales Agent')).id;
    const ok = await api().post('/api/users').set(h).send({ email: 'ok@t.test', fullName: 'Ok Agent', roleId: agentRole });
    expect(ok.status).toBe(201);
    expect((await prisma.user.findUniqueOrThrow({ where: { email: 'ok@t.test' } })).teamId).toBe(A.team.id);
    const bad = await api().post('/api/users').set(h).send({ email: 'bad@t.test', fullName: 'Bad Agent', roleId: agentRole, teamId: B.team.id });
    expect(bad.status).toBe(403);
  });
  it('a leader cannot create admin-level or higher-privileged users (no privilege escalation)', async () => {
    const A = await mkSalesTeam('A'); const { h } = await as(A.leader);
    for (const rn of ['Super Admin', 'Sales Team Leader', 'Accountant']) {
      const r = await api().post('/api/users').set(h).send({ email: `${rn.replace(/ /g, '')}@t.test`, fullName: 'X Y', roleId: (await role(rn)).id });
      expect(r.status, rn).toBe(403);
    }
  });
  it('a leader cannot see, edit or disable users from another team', async () => {
    const A = await mkSalesTeam('A'); const B = await mkSalesTeam('B'); const { h } = await as(A.leader);
    const victim = B.agents[0];
    expect((await api().get(`/api/users/${victim.id}`).set(h)).status).toBe(404);
    expect((await api().patch(`/api/users/${victim.id}`).set(h).send({ fullName: 'Hacked' })).status).toBe(404);
    expect((await api().post(`/api/users/${victim.id}/disable`).set(h)).status).toBe(404);
    const list = await api().get('/api/users').set(h);
    expect(list.body.data.every((u: any) => u.teamId === A.team.id)).toBe(true);
  });
  it('a leader can add an unassigned user to his team and release a member, but not move between other teams', async () => {
    const A = await mkSalesTeam('A'); const B = await mkSalesTeam('B'); const { h } = await as(A.leader);
    const free = await mkUser('Sales Agent');
    expect((await api().post(`/api/users/${free.id}/move`).set(h).send({ teamId: A.team.id })).status).toBe(200);
    expect((await api().post(`/api/users/${free.id}/move`).set(h).send({ teamId: null })).status).toBe(200);
    expect((await api().post(`/api/users/${B.agents[0].id}/move`).set(h).send({ teamId: A.team.id })).status).toBe(404);
    expect((await api().post(`/api/users/${A.agents[0].id}/move`).set(h).send({ teamId: B.team.id })).status).toBe(403);
    const hist = await prisma.teamMembershipHistory.findMany({ where: { userId: free.id } });
    expect(hist.length).toBe(2);
  });
  it('Super Admin moves users between teams (history kept); cross-department is refused', async () => {
    const admin = await superToken(); const A = await mkSalesTeam('A'); const B = await mkSalesTeam('B'); const ops = await mkTeam('Ops', 'OPERATIONS');
    expect((await api().post(`/api/users/${A.agents[0].id}/move`).set(auth(admin)).send({ teamId: B.team.id })).status).toBe(200);
    expect((await api().post(`/api/users/${A.agents[1].id}/move`).set(auth(admin)).send({ teamId: ops.id })).status).toBe(400);
  });
  it('cannot disable yourself or the last Super Admin; disabling reports pending work', async () => {
    const admin = await superToken(); const me = await prisma.user.findFirstOrThrow({ where: { role: { name: 'Super Admin' } } });
    expect((await api().post(`/api/users/${me.id}/disable`).set(auth(admin))).status).toBe(400);
    const A = await mkSalesTeam('A');
    const r = await api().post(`/api/users/${A.agents[0].id}/disable`).set(auth(admin));
    expect(r.status).toBe(200); expect(r.body.data.pendingReassignment).toHaveProperty('total');
  });
  it('writes audit entries for org changes', async () => {
    const admin = await superToken();
    await api().post('/api/teams').set(auth(admin)).send({ name: 'Audited', departmentId: (await dept('SALES')).id });
    expect(await prisma.auditLog.count({ where: { action: 'team.create' } })).toBe(1);
  });
});
