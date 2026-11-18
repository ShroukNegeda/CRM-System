import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/common/prisma.js';
import { MockProvider } from '../src/modules/channels/providers.js';
import { api, as, auth, mkChannel, mkSalesTeam, mkTeam, mkUser, postWebhook, resetDb, superToken, waText } from './helpers.js';

beforeEach(resetDb);

async function scene() {
  const A = await mkSalesTeam('A', 1); await mkChannel(A.team.id, 'WHATSAPP', 'WA_A');
  await postWebhook('whatsapp', waText('WA_A', '01012345678', 'wamid.1', 'I want a visa', 'Mohamed'));
  const conv = await prisma.conversation.findFirstOrThrow();
  const agent = A.agents[0]; const { h } = await as(agent);
  return { A, conv, agent, h };
}
const createFile = (h: any, conversationId: string, body: Record<string, unknown> = {}) =>
  api().post('/api/files').set(h).send({ conversationId, serviceType: 'Schengen visa', serviceAmount: 10000, paidAmount: 0, ...body });

describe('contract — the three payment cases', () => {
  it('paid = total → FULLY_PAID, remaining 0', async () => {
    const { conv, h } = await scene();
    const r = await createFile(h, conv.id, { paidAmount: 10000 });
    expect(r.status).toBe(201);
    expect(r.body.data.classification).toBe('FULLY_PAID'); expect(r.body.data.contract.remainingAmount).toBe('0.00');
  });
  it('paid = 0 → PAY_AFTER_APPROVAL, remaining = total (automatic)', async () => {
    const { conv, h } = await scene();
    const r = await createFile(h, conv.id, { paidAmount: 0 });
    expect(r.body.data.classification).toBe('PAY_AFTER_APPROVAL'); expect(r.body.data.contract.remainingAmount).toBe('10000.00');
  });
  it('0 < paid < total → PARTIALLY_PAID, shows the remaining', async () => {
    const { conv, h } = await scene();
    const r = await createFile(h, conv.id, { paidAmount: 4000 });
    expect(r.body.data.classification).toBe('PARTIALLY_PAID'); expect(r.body.data.contract.remainingAmount).toBe('6000.00');
  });
  it('paid above the total is rejected; the client can never send total/remaining', async () => {
    const { conv, h } = await scene();
    expect((await createFile(h, conv.id, { paidAmount: 10001 })).status).toBe(422);
    const r = await createFile(h, conv.id, { paidAmount: 0, remainingAmount: 1, totalAmount: 1 });
    expect(r.body.data.contract.totalAmount).toBe('10000.00'); // extra fields ignored, server computes
  });
});

describe('contract — translation checkbox and commission base', () => {
  it('translation required → separate fee line, total = service + translation, commission base = service only', async () => {
    const { conv, h } = await scene();
    const r = await createFile(h, conv.id, { translationRequired: true, translationAmount: 1000 });
    const c = r.body.data.contract;
    expect(c.serviceAmount).toBe('10000.00'); expect(c.translationAmount).toBe('1000.00'); expect(c.totalAmount).toBe('11000.00');
    expect(c.commissionBase).toBe('10000.00'); expect(c.lineItems.map((l: any) => l.type).sort()).toEqual(['SERVICE', 'TRANSLATION']);
  });
  it('checkbox on without a fee is rejected; checkbox off ignores any fee sent', async () => {
    const { conv, h } = await scene();
    expect((await createFile(h, conv.id, { translationRequired: true })).status).toBe(422);
    const r = await createFile(h, conv.id, { translationRequired: false, translationAmount: 999 });
    expect(r.body.data.contract.translationAmount).toBe('0.00'); expect(r.body.data.contract.lineItems.length).toBe(1);
  });
  it('sales can edit price before submission; changes are audited with price history', async () => {
    const { conv, h } = await scene();
    const f = (await createFile(h, conv.id)).body.data;
    const r = await api().patch(`/api/files/${f.id}/contract`).set(h).send({ serviceAmount: 12000, translationRequired: true, translationAmount: 500, paidAmount: 2000 });
    expect(r.status).toBe(200);
    expect(r.body.data.contract.totalAmount).toBe('12500.00'); expect(r.body.data.contract.remainingAmount).toBe('10500.00'); expect(r.body.data.classification).toBe('PARTIALLY_PAID');
    expect(await prisma.contractPriceChange.count()).toBe(1); expect(await prisma.auditLog.count({ where: { action: 'contract.update' } })).toBe(1);
  });
  it('after submission to operations the agent can no longer change the price', async () => {
    const { conv, h } = await scene();
    const f = (await createFile(h, conv.id)).body.data;
    await prisma.customerFile.update({ where: { id: f.id }, data: { status: 'SENT_TO_OPERATIONS' } });
    expect((await api().patch(`/api/files/${f.id}/contract`).set(h).send({ serviceAmount: 1 })).status).toBe(403);
  });
});

describe('operations can add translation but never edit the sales price', () => {
  async function submitted() {
    const s = await scene();
    const f = (await createFile(s.h, s.conv.id, { paidAmount: 10000 })).body.data;
    const ops = await mkUser('Operations Agent'); const opsAuth = await as(ops);
    await prisma.customerFile.update({ where: { id: f.id }, data: { status: 'IN_PROGRESS', operationsAssigneeId: ops.id } });
    return { ...s, f, ops, opsAuth };
  }
  it('ops adds a translation line: total grows, service amount untouched, classification recalculated', async () => {
    const { f, opsAuth } = await submitted();
    const r = await api().post(`/api/files/${f.id}/contract/line-items`).set(opsAuth.h).send({ type: 'TRANSLATION', amount: 800 });
    expect(r.status).toBe(201);
    const c = r.body.data.contract;
    expect(c.serviceAmount).toBe('10000.00'); expect(c.translationAmount).toBe('800.00'); expect(c.totalAmount).toBe('10800.00'); expect(c.remainingAmount).toBe('800.00');
    expect(c.commissionBase).toBe('10000.00'); expect(r.body.data.classification).toBe('PARTIALLY_PAID');
    expect(c.lineItems.find((l: any) => l.type === 'TRANSLATION').addedByRole).toBe('OPERATIONS');
  });
  it('ops cannot edit the service price (PATCH contract) nor add a non-translation line', async () => {
    const { f, opsAuth } = await submitted();
    expect((await api().patch(`/api/files/${f.id}/contract`).set(opsAuth.h).send({ serviceAmount: 1, reason: 'cheating' })).status).toBe(403);
    expect((await api().post(`/api/files/${f.id}/contract/line-items`).set(opsAuth.h).send({ type: 'SERVICE', amount: 1 })).status).toBe(400);
    expect((await prisma.contract.findFirstOrThrow()).serviceAmount.toFixed(2)).toBe('10000.00');
  });
  it('ops only sees files assigned to them (not the whole sales team)', async () => {
    const { f, opsAuth } = await submitted();
    expect((await api().get(`/api/files/${f.id}`).set(opsAuth.h)).status).toBe(200);
    const other = await as(await mkUser('Operations Agent'));
    expect((await api().get(`/api/files/${f.id}`).set(other.h)).status).toBe(404);
  });
  it('ops sees the customer phone masked', async () => {
    const { f, opsAuth } = await submitted();
    const r = await api().get(`/api/files/${f.id}`).set(opsAuth.h);
    expect(r.body.data.customer.phone).toBe('010******78');
  });
});

describe('file lifecycle', () => {
  it('generates unique sequential reference numbers; one open file per conversation', async () => {
    const { A, conv, h } = await scene();
    await postWebhook('whatsapp', waText('WA_A', '01111111111', 'wamid.2', 'hi', 'Other'));
    const conv2 = await prisma.conversation.findFirstOrThrow({ where: { id: { not: conv.id } } });
    const [r1, r2] = await Promise.all([createFile(h, conv.id), createFile((await as(A.leader)).h, conv2.id)]);
    expect(r1.status).toBe(201); expect(r2.status).toBe(201);
    const refs = [r1.body.data.referenceNumber, r2.body.data.referenceNumber];
    expect(new Set(refs).size).toBe(2); expect(refs[0]).toMatch(/^CF-\d{4}-\d{6}$/);
    expect((await createFile(h, conv.id)).status).toBe(409);
  });
  it('creates the customer (phone encrypted), converts the lead, and records the full timeline + source', async () => {
    const { conv, h } = await scene();
    const r = await createFile(h, conv.id);
    expect((await prisma.lead.findFirstOrThrow()).status).toBe('CONVERTED');
    const cust = await prisma.customer.findFirstOrThrow(); expect(cust.phoneEnc).not.toContain('0101234');
    const detail = await api().get(`/api/files/${r.body.data.id}`).set(h);
    expect(detail.body.data.events[0].type).toBe('file.created'); expect(detail.body.data.events[0].meta.source).toBe('WA_A');
    expect(detail.body.data.assignments.length).toBe(1);
  });
  it('sends the fixed payment message into the chat and opens a payment request', async () => {
    const { conv, h } = await scene();
    const f = (await createFile(h, conv.id)).body.data;
    const r = await api().post(`/api/files/${f.id}/payment-request`).set(h).send({});
    expect(r.status).toBe(201);
    expect(MockProvider.sent.at(-1)?.text).toMatch(/transfer/i);
    expect((await prisma.customerFile.findUniqueOrThrow({ where: { id: f.id } })).status).toBe('AWAITING_PAYMENT');
    expect(await prisma.paymentRequest.count({ where: { status: 'OPEN' } })).toBe(1);
  });
  it('sales cannot jump a file straight to operations states through the status endpoint', async () => {
    const { conv, h } = await scene(); const f = (await createFile(h, conv.id)).body.data;
    expect((await api().post(`/api/files/${f.id}/status`).set(h).send({ status: 'SENT_TO_OPERATIONS' })).status).toBe(400);
    expect((await api().post(`/api/files/${f.id}/status`).set(h).send({ status: 'AWAITING_PAYMENT' })).status).toBe(200);
  });
  it('filters by the 3 classifications; another team cannot see the file', async () => {
    const { conv, h } = await scene(); await createFile(h, conv.id, { paidAmount: 10000 });
    expect((await api().get('/api/files').query({ classification: 'FULLY_PAID' }).set(h)).body.data.length).toBe(1);
    expect((await api().get('/api/files').query({ classification: 'PARTIALLY_PAID' }).set(h)).body.data.length).toBe(0);
    const B = await mkSalesTeam('B', 1); const bh = (await as(B.leader)).h;
    expect((await api().get('/api/files').set(bh)).body.data).toEqual([]);
    const fid = (await prisma.customerFile.findFirstOrThrow()).id;
    expect((await api().get(`/api/files/${fid}`).set(bh)).status).toBe(404);
    expect((await api().patch(`/api/files/${fid}/contract`).set(bh).send({ serviceAmount: 1 })).status).toBe(404);
  });
  it('follow-up tasks: create, list mine, overdue filter, complete; leaders can assign inside the team only', async () => {
    const { A, conv, h } = await scene(); const f = (await createFile(h, conv.id)).body.data;
    const t = await api().post('/api/tasks').set(h).send({ title: 'Call the customer', fileId: f.id, dueAt: new Date(Date.now() - 3600_000).toISOString() });
    expect(t.status).toBe(201);
    expect((await api().get('/api/tasks').query({ overdue: true }).set(h)).body.data.length).toBe(1);
    expect((await api().post(`/api/tasks/${t.body.data.id}/complete`).set(h)).status).toBe(204);
    expect((await api().get('/api/tasks').set(h)).body.data.length).toBe(0);
    const outsider = await mkUser('Sales Agent');
    expect((await api().post('/api/tasks').set((await as(A.leader)).h).send({ title: 'x1', assigneeId: outsider.id })).status).toBe(403);
  });
});

describe('leads', () => {
  it('bulk qualify and filter', async () => {
    const { h } = await scene();
    const leads = (await api().get('/api/leads').set(h)).body.data;
    expect((await api().post('/api/leads/bulk-qualify').set(h).send({ ids: leads.map((l: any) => l.id), qualification: 'NOT_POTENTIAL' })).body.data.updated).toBe(1);
    expect((await api().get('/api/leads').query({ qualification: 'NOT_POTENTIAL' }).set(h)).body.data.length).toBe(1);
  });
  it('leader can link two customer records of the same person (same team only)', async () => {
    const { A, conv } = await scene(); const lh = (await as(A.leader)).h;
    const c1 = await prisma.customer.create({ data: { fullName: 'P', teamId: A.team.id } }); const c2 = await prisma.customer.create({ data: { fullName: 'P (FB)', teamId: A.team.id } });
    await prisma.conversation.update({ where: { id: conv.id }, data: { customerId: c1.id } });
    expect((await api().post(`/api/customers/${c1.id}/merge`).set(lh).send({ intoCustomerId: c2.id })).status).toBe(204);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } })).customerId).toBe(c2.id);
    const other = await prisma.customer.create({ data: { fullName: 'X', teamId: (await mkTeam('Other')).id } });
    expect((await api().post(`/api/customers/${c2.id}/merge`).set(lh).send({ intoCustomerId: other.id })).status).toBe(404);
  });
});
