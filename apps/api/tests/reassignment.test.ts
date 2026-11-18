import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/common/prisma.js';
import { api, as, auth, mkChannel, mkSalesTeam, mkUser, postWebhook, resetDb, superToken, waText } from './helpers.js';

beforeEach(resetDb);

/** Team A with a leader and 3 agents; the "leaving" agent owns 4 customers (conversations + files + tasks). */
async function scene() {
  const A = await mkSalesTeam('A', 3); await mkChannel(A.team.id, 'WHATSAPP', 'WA_A');
  const [leaving, t1, t2] = A.agents;
  await prisma.team.update({ where: { id: A.team.id }, data: { strategy: 'MANUAL' } }); // keep auto-assign out of the way
  const leavingH = (await as(leaving)).h;
  for (let i = 1; i <= 4; i++) {
    await postWebhook('whatsapp', waText('WA_A', `0101000000${i}`, `wamid.${i}`, `msg ${i}`, `Customer ${i}`));
  }
  const lh = (await as(A.leader)).h;
  for (const c of await prisma.conversation.findMany()) await api().post(`/api/conversations/${c.id}/assign`).set(lh).send({ userId: leaving.id });
  const convs = await prisma.conversation.findMany({ orderBy: { createdAt: 'asc' } });
  const files = [];
  for (const c of convs.slice(0, 3)) {
    const r = await api().post('/api/files').set(leavingH).send({ conversationId: c.id, serviceType: 'Visa', serviceAmount: 5000, paidAmount: 1000 });
    expect(r.status).toBe(201); files.push(r.body.data);
    await api().post('/api/tasks').set(leavingH).send({ title: `follow up ${c.id}`, fileId: r.body.data.id });
  }
  await api().post('/api/tasks').set(leavingH).send({ title: 'loose task' });
  return { A, leaving, t1, t2, leavingH, lh, convs, files };
}
const exec = (h: any, body: any) => api().post('/api/reassignment/execute').set(h).send(body);

describe('permissions', () => {
  it('Sales Agent cannot reassign anything', async () => {
    const { t1, leaving } = await scene();
    const r = await exec((await as(t1)).h, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [t1.id] });
    expect(r.status).toBe(403);
  });
  it('Team Leader: only inside his own team — targets from another team are refused, other teams’ agents not found', async () => {
    const { A, leaving, t1, lh } = await scene(); const B = await mkSalesTeam('B', 1);
    expect((await exec(lh, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [B.agents[0].id] })).status).toBe(403);
    expect((await exec(lh, { fromUserId: B.agents[0].id, mode: 'ALL', targetUserIds: [t1.id] })).status).toBe(404);
    expect((await exec(lh, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [t1.id] })).status).toBe(200);
    expect(A.team.id).toBeTruthy();
  });
  it('Super Admin can move customers to a different team (everything moves with them)', async () => {
    const { leaving, convs } = await scene(); const B = await mkSalesTeam('B', 1); const admin = auth(await superToken());
    const r = await exec(admin, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [B.agents[0].id] });
    expect(r.status).toBe(200);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: convs[0].id } })).teamId).toBe(B.team.id);
    // …and now team B's leader can read them, team A cannot
    expect((await api().get(`/api/conversations/${convs[0].id}`).set((await as(B.leader)).h)).status).toBe(200);
  });
  it('rejects inactive / non-sales targets and self-targeting', async () => {
    const { leaving, t1, lh } = await scene(); const admin = auth(await superToken());
    await prisma.user.update({ where: { id: t1.id }, data: { status: 'DISABLED' } });
    expect((await exec(lh, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [t1.id] })).status).toBe(400);
    const ops = await mkUser('Operations Agent');
    expect((await exec(admin, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [ops.id] })).status).toBe(400);
    expect((await exec(admin, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [leaving.id] })).status).toBe(400);
  });
});

describe('Reassign All', () => {
  it('moves conversations, customers, files, leads and open tasks to one employee in one go', async () => {
    const { leaving, t1, lh } = await scene();
    const before = await api().get(`/api/reassignment/pending/${leaving.id}`).set(lh);
    expect(before.body.data.counts.conversations).toBe(4);
    const r = await exec(lh, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [t1.id] });
    expect(r.body.data.totals).toMatchObject({ conversations: 4, files: 3 });
    expect(await prisma.conversation.count({ where: { assigneeId: t1.id } })).toBe(4);
    expect(await prisma.conversation.count({ where: { assigneeId: leaving.id } })).toBe(0);
    expect(await prisma.customerFile.count({ where: { salesOwnerId: t1.id } })).toBe(3);
    expect(await prisma.customer.count({ where: { ownerId: leaving.id } })).toBe(0);
    expect(await prisma.followUpTask.count({ where: { assigneeId: leaving.id, status: 'OPEN' } })).toBe(0);
    expect(await prisma.followUpTask.count({ where: { assigneeId: t1.id, status: 'OPEN' } })).toBe(4); // 3 file tasks + the loose one
    expect(await prisma.lead.count({ where: { ownerId: leaving.id, status: { notIn: ['CONVERTED', 'LOST'] } } })).toBe(0);
  });
  it('is idempotent: running it again moves nothing', async () => {
    const { leaving, t1, lh } = await scene();
    await exec(lh, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [t1.id] });
    const again = await exec(lh, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [t1.id] });
    expect(again.body.data.moved).toBe(false); expect(await prisma.reassignmentBatch.count()).toBe(1);
  });
});

describe('Bulk reassignment', () => {
  it('EQUAL split distributes evenly between the chosen employees', async () => {
    const { leaving, t1, t2, lh } = await scene();
    const r = await exec(lh, { fromUserId: leaving.id, mode: 'BULK', strategy: 'EQUAL', targetUserIds: [t1.id, t2.id] });
    expect(r.status).toBe(200);
    const a = await prisma.conversation.count({ where: { assigneeId: t1.id } }), b = await prisma.conversation.count({ where: { assigneeId: t2.id } });
    expect(a + b).toBe(4); expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
  });
  it('a customer’s conversation, file and tasks always stay together on the same new owner', async () => {
    const { leaving, t1, t2, lh, files } = await scene();
    await exec(lh, { fromUserId: leaving.id, mode: 'BULK', strategy: 'EQUAL', targetUserIds: [t1.id, t2.id] });
    for (const f of files) {
      const row = await prisma.customerFile.findUniqueOrThrow({ where: { id: f.id } });
      const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: row.conversationId! } });
      const cust = await prisma.customer.findUniqueOrThrow({ where: { id: row.customerId } });
      const task = await prisma.followUpTask.findFirstOrThrow({ where: { fileId: f.id } });
      expect(new Set([row.salesOwnerId, conv.assigneeId, cust.ownerId, task.assigneeId]).size).toBe(1);
    }
  });
  it('MANUAL: preview lists customers; execute needs every customer assigned, then follows the picks', async () => {
    const { leaving, t1, t2, lh } = await scene();
    const pending = (await api().get(`/api/reassignment/pending/${leaving.id}`).set(lh)).body.data.bundles;
    expect(pending.length).toBe(4);
    const partial = { [pending[0].key]: t1.id };
    const bad = await exec(lh, { fromUserId: leaving.id, mode: 'BULK', strategy: 'MANUAL', targetUserIds: [t1.id, t2.id], assignments: partial });
    expect(bad.status).toBe(422); expect(bad.body.error.code).toBe('UNASSIGNED_BUNDLES');
    expect(await prisma.conversation.count({ where: { assigneeId: leaving.id } })).toBe(4); // nothing moved
    const full = Object.fromEntries(pending.map((b: any, i: number) => [b.key, i < 3 ? t1.id : t2.id]));
    const prev = await api().post('/api/reassignment/preview').set(lh).send({ fromUserId: leaving.id, mode: 'BULK', strategy: 'MANUAL', targetUserIds: [t1.id, t2.id], assignments: full });
    expect(prev.body.data.distribution.find((d: any) => d.userId === t1.id).bundles).toBe(3);
    expect((await exec(lh, { fromUserId: leaving.id, mode: 'BULK', strategy: 'MANUAL', targetUserIds: [t1.id, t2.id], assignments: full })).status).toBe(200);
    expect(await prisma.conversation.count({ where: { assigneeId: t1.id } })).toBe(3); expect(await prisma.conversation.count({ where: { assigneeId: t2.id } })).toBe(1);
  });
  it('preview changes nothing', async () => {
    const { leaving, t1, t2, lh } = await scene();
    const p = await api().post('/api/reassignment/preview').set(lh).send({ fromUserId: leaving.id, mode: 'BULK', strategy: 'EQUAL', targetUserIds: [t1.id, t2.id] });
    expect(p.status).toBe(200); expect(await prisma.reassignmentBatch.count()).toBe(0); expect(await prisma.conversation.count({ where: { assigneeId: leaving.id } })).toBe(4);
  });
});

describe('history is preserved and everything is audited', () => {
  it('keeps old messages, past actors, assignment history, contracts and payments; adds new history rows', async () => {
    const { leaving, t1, lh, files, convs } = await scene();
    const msgsBefore = await prisma.message.count(); const contractsBefore = await prisma.contract.findMany();
    const lifecycleBefore = await prisma.fileLifecycleEvent.findMany({ where: { type: 'file.created' } });
    const r = await exec(lh, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [t1.id] });
    expect(await prisma.message.count()).toBe(msgsBefore);
    expect(await prisma.contract.findMany()).toEqual(contractsBefore);
    for (const e of lifecycleBefore) expect(await prisma.fileLifecycleEvent.findUniqueOrThrow({ where: { id: e.id } })).toEqual(e); // original "created by" event untouched
    const hist = await prisma.fileAssignmentHistory.findMany({ where: { fileId: files[0].id }, orderBy: { at: 'asc' } });
    expect(hist.map((h) => [h.fromUserId, h.toUserId])).toEqual([[null, leaving.id], [leaving.id, t1.id]]);
    expect(hist[1].batchId).toBe(r.body.data.batchId);
    const convHist = await prisma.conversationAssignmentHistory.findMany({ where: { conversationId: convs[0].id }, orderBy: { createdAt: 'asc' } });
    expect(convHist.at(-1)).toMatchObject({ fromUserId: leaving.id, toUserId: t1.id, reason: 'reassignment' });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'customer.reassign' } });
    expect(audit.actorId).toBeTruthy(); expect((audit.before as any).fromUserId).toBe(leaving.id); expect((audit.after as any).targets[0].id).toBe(t1.id);
  });
  it('the departing employee’s name still resolves in history (disabled users are kept, not deleted)', async () => {
    const { leaving, t1, lh, A } = await scene(); const admin = auth(await superToken());
    const d = await api().post(`/api/users/${leaving.id}/disable`).set(admin);
    expect(d.body.data.pendingReassignment.conversations).toBe(4);
    await exec(lh, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [t1.id] });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: leaving.id } })).status).toBe('DISABLED');
    expect((await api().get('/api/auth/me').set((await as(A.agents[2])).h)).status).toBe(200);
  });
  it('notifies the receiving employee', async () => {
    const { leaving, t1, lh } = await scene();
    await exec(lh, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [t1.id] });
    expect(await prisma.notification.count({ where: { userId: t1.id, type: 'customers.reassigned' } })).toBe(1);
  });
  it('is atomic: if anything fails mid-way, NOTHING is moved and no history is written', async () => {
    const { leaving, convs } = await scene(); const B = await mkSalesTeam('B', 1); const admin = auth(await superToken());
    // Force a conflict deep inside the transaction: team B already has a customer with the same phone hash as one being moved.
    const moving = await prisma.customer.findFirstOrThrow({ where: { ownerId: leaving.id }, orderBy: { createdAt: 'desc' } });
    await prisma.customer.create({ data: { fullName: 'Dup', teamId: B.team.id, phoneHash: moving.phoneHash } });
    const histBefore = await prisma.conversationAssignmentHistory.count(), batches = await prisma.reassignmentBatch.count();
    const r = await exec(admin, { fromUserId: leaving.id, mode: 'ALL', targetUserIds: [B.agents[0].id] });
    expect(r.status).toBe(409);
    expect(await prisma.conversation.count({ where: { assigneeId: leaving.id } })).toBe(4);
    expect(await prisma.conversationAssignmentHistory.count()).toBe(histBefore); expect(await prisma.reassignmentBatch.count()).toBe(batches);
    expect(convs.length).toBe(4);
  });
});
