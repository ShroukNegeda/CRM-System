import http from 'node:http';
import { io as client } from 'socket.io-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/common/prisma.js';
import { initSocket } from '../src/realtime/socket.js';
import { bus } from '../src/common/events.js';
import { api, app, auth, fbText, mkChannel, mkSalesTeam, mkUser, postWebhook, resetDb, superToken, tokenFor } from './helpers.js';

let server: http.Server; let port = 0;
beforeAll(async () => { server = http.createServer(app); initSocket(server); await new Promise<void>((r) => server.listen(0, r)); port = (server.address() as any).port; });
afterAll(() => { server.close(); });
beforeEach(resetDb);

const connect = (token: string) => new Promise<ReturnType<typeof client>>((res, rej) => {
  const s = client(`http://localhost:${port}`, { auth: { token }, transports: ['websocket'] });
  s.on('connect', () => res(s)); s.on('connect_error', rej);
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Socket.IO realtime', () => {
  it('rejects unauthenticated sockets', async () => {
    await expect(connect('bad-token')).rejects.toBeTruthy();
  });
  it('delivers new-message events only to the assigned agent, his team leader and admins — never to other teams or other agents', async () => {
    const A = await mkSalesTeam('A', 2); const B = await mkSalesTeam('B', 1);
    await mkChannel(A.team.id, 'MESSENGER', 'PAGE_A');
    await prisma.user.update({ where: { id: A.agents[1].id }, data: { presence: 'OFFLINE' } }); // only agent 0 is eligible
    const sockets = {
      assigned: await connect(await tokenFor(A.agents[0].email)), otherAgent: await connect(await tokenFor(A.agents[1].email)),
      leaderA: await connect(await tokenFor(A.leader.email)), leaderB: await connect(await tokenFor(B.leader.email)), agentB: await connect(await tokenFor(B.agents[0].email)),
    };
    const got: Record<string, any[]> = {}; for (const [k, s] of Object.entries(sockets)) { got[k] = []; s.on('message.created', (p) => got[k].push(p)); }
    await postWebhook('messenger', fbText('PAGE_A', 'psid-1', 'mid-1', 'hello'));
    await wait(400);
    expect(got.assigned.length).toBe(1); expect(got.leaderA.length).toBe(1);
    expect(got.otherAgent.length).toBe(0); expect(got.leaderB.length).toBe(0); expect(got.agentB.length).toBe(0);
    expect(JSON.stringify(got.assigned[0])).not.toMatch(/phone|\d{9,}/); // payload carries ids only
    Object.values(sockets).forEach((s) => s.disconnect());
  });
  it('connect → ONLINE, disconnect → OFFLINE (after grace), idle/active events; disabling kicks the socket', async () => {
    const A = await mkSalesTeam('A', 1); const u = A.agents[0];
    await prisma.user.update({ where: { id: u.id }, data: { presence: 'OFFLINE' } });
    const s = await connect(await tokenFor(u.email)); await wait(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).presence).toBe('ONLINE');
    s.emit('presence:idle'); await wait(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).presence).toBe('IDLE');
    s.emit('presence:active'); await wait(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).presence).toBe('ONLINE');
    s.disconnect(); await wait(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).presence).toBe('OFFLINE');
    expect(await prisma.presenceLog.count({ where: { userId: u.id } })).toBeGreaterThanOrEqual(4);
    const admin = await mkUser('Super Admin');
    const s2 = await connect(await tokenFor(u.email)); let kicked = false; s2.on('disconnect', () => { kicked = true; });
    const { killUserSessions } = await import('../src/modules/auth/auth.routes.js'); await killUserSessions(u.id); await wait(300);
    expect(kicked).toBe(true); expect(admin.id).toBeTruthy();
  });
  it('drops team-room access immediately after a per-user permission is revoked', async () => {
    const A = await mkSalesTeam('permission-revocation', 1); const leader = A.leader;
    const leaderToken = await tokenFor(leader.email);
    const first = await connect(leaderToken); const firstEvents: unknown[] = [];
    first.on('conversation.updated', (event) => firstEvents.push(event));
    bus.emit('conversation.updated', { conversationId: 'before-revocation', teamId: A.team.id, assigneeId: null });
    await wait(100);
    expect(firstEvents).toHaveLength(1);

    const kicked = new Promise<void>((resolve) => first.once('disconnect', () => resolve()));
    const admin = auth(await superToken());
    const revoked = await api().put(`/api/rbac/users/${leader.id}/permissions/conversation.read.team`).set(admin).send({ effect: 'DENY' });
    expect(revoked.status).toBe(200);
    await kicked;

    const reconnected = await connect(leaderToken); const afterEvents: unknown[] = [];
    reconnected.on('conversation.updated', (event) => afterEvents.push(event));
    bus.emit('conversation.updated', { conversationId: 'after-revocation', teamId: A.team.id, assigneeId: null });
    await wait(100);
    expect(afterEvents).toHaveLength(0);
    first.disconnect(); reconnected.disconnect();
  });
});
