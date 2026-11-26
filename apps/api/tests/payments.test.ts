import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/common/prisma.js';
import { api, as, auth, mkChannel, mkSalesTeam, postWebhook, resetDb, superToken, waText } from './helpers.js';

beforeEach(resetDb);

async function paymentScene(translation = 0) {
  const team = await mkSalesTeam('Treasury sales', 1);
  await mkChannel(team.team.id, 'WHATSAPP', 'WA_TREASURY_TEST');
  await postWebhook('whatsapp', waText('WA_TREASURY_TEST', '01012345678', 'wamid.treasury', 'I need a visa'));
  const conversation = await prisma.conversation.findFirstOrThrow();
  const agentAuth = await as(team.agents[0]);
  const fileResponse = await api().post('/api/files').set(agentAuth.h).send({
    conversationId: conversation.id, serviceType: 'Visa service', serviceAmount: 10000,
    ...(translation ? { translationRequired: true, translationAmount: translation } : {}),
  });
  expect(fileResponse.status).toBe(201);
  const file = fileResponse.body.data;
  const request = async (amount: string) => api().post('/api/payments/requests').set(agentAuth.h).send({ fileId: file.id, amount, purpose: 'Contract balance', method: 'BANK_TRANSFER' });
  const account = await prisma.treasuryAccount.create({ data: { name: 'Test bank account', currency: 'EGP' } });
  return { file, agentAuth, account, treasuryAuth: auth(await superToken()), request };
}

async function receipt(s: Awaited<ReturnType<typeof paymentScene>>, requestId: string, body: Record<string, unknown>) {
  return api().post(`/api/payments/requests/${requestId}/receipts`).set(s.treasuryAuth).send({
    expectedVersion: 1, amount: '1000.00', paymentDate: new Date().toISOString(), method: 'BANK_TRANSFER', treasuryAccountId: s.account.id, ...body,
  });
}

describe('treasury payment collection', () => {
  it('allows treasury users to create a zero-opening-balance account and audits it', async () => {
    const s = await paymentScene();
    const r = await api().post('/api/payments/accounts').set(s.treasuryAuth).send({ name: 'Cashbox North', currency: 'EGP' });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ name: 'Cashbox North', currency: 'EGP', balance: '0.00' });
    expect(await prisma.auditLog.count({ where: { action: 'treasury.account_created', entityId: r.body.data.id } })).toBe(1);
    expect((await api().post('/api/payments/accounts').set(s.agentAuth.h).send({ name: 'Unauthorized', currency: 'EGP' })).status).toBe(403);
  });

  it('audits account deactivation and preserves its balance and receipt history', async () => {
    const s = await paymentScene(); const pr = await s.request('1000.00');
    expect((await receipt(s, pr.body.data.id, { amount: '1000.00', transactionReference: 'ACCOUNT-HISTORY-1' })).status).toBe(201);
    const result = await api().patch(`/api/payments/accounts/${s.account.id}/status`).set(s.treasuryAuth).send({ isActive: false });
    expect(result.status).toBe(200);
    expect(result.body.data.isActive).toBe(false);
    expect((await api().get('/api/payments/accounts').set(s.treasuryAuth)).body.data.find((x: any) => x.id === s.account.id).balance).toBe('1000.00');
    expect(await prisma.auditLog.count({ where: { action: 'treasury.account_deactivated', entityId: s.account.id } })).toBe(1);
    const another = await s.request('1000.00');
    const blocked = await receipt(s, another.body.data.id, { amount: '1000.00' });
    expect(blocked.status).toBe(400);
    expect(await prisma.payment.count({ where: { treasuryAccountId: s.account.id, status: 'CONFIRMED' } })).toBe(1);
  });

  it('creates a scoped payment request with purpose, method, and amount', async () => {
    const s = await paymentScene();
    const r = await s.request('6000.00');
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ amountRequested: '6000.00', purpose: 'Contract balance', method: 'BANK_TRANSFER', status: 'OPEN' });
  });

  it('confirms a full receipt and updates the contract and account balance', async () => {
    const s = await paymentScene(); const pr = await s.request('10000.00');
    const r = await receipt(s, pr.body.data.id, { amount: '10000.00', transactionReference: 'BANK-100' });
    expect(r.status).toBe(201);
    const file = await api().get(`/api/files/${s.file.id}`).set(s.agentAuth.h);
    expect(file.body.data.contract).toMatchObject({ paidAmount: '10000.00', remainingAmount: '0.00' });
    expect(file.body.data.classification).toBe('FULLY_PAID');
    const accounts = await api().get('/api/payments/accounts').set(s.treasuryAuth);
    expect(accounts.body.data[0].balance).toBe('10000.00');
  });

  it('supports multiple partial receipts and closes the request when fully paid', async () => {
    const s = await paymentScene(); const pr = await s.request('10000.00');
    expect((await receipt(s, pr.body.data.id, { amount: '4000.00' })).status).toBe(201);
    const second = await api().post(`/api/payments/requests/${pr.body.data.id}/receipts`).set(s.treasuryAuth).send({ expectedVersion: 2, amount: '6000.00', paymentDate: new Date().toISOString(), method: 'CASH', treasuryAccountId: s.account.id });
    expect(second.status).toBe(201);
    const detail = await api().get(`/api/payments/requests/${pr.body.data.id}`).set(s.treasuryAuth);
    expect(detail.body.data.status).toBe('PAID');
    expect(detail.body.data.file.contract).toMatchObject({ paidAmount: '10000.00', remainingAmount: '0.00' });
    expect(detail.body.data.payments).toHaveLength(2);
  });

  it('rejects a repeated confirmation using a stale request version', async () => {
    const s = await paymentScene(); const pr = await s.request('10000.00');
    expect((await receipt(s, pr.body.data.id, { amount: '2000.00' })).status).toBe(201);
    const repeat = await receipt(s, pr.body.data.id, { amount: '2000.00' });
    expect(repeat.status).toBe(409);
    expect(await prisma.payment.count({ where: { fileId: s.file.id, status: 'CONFIRMED' } })).toBe(1);
  });

  it('prevents contract overpayment and request creation above the current balance', async () => {
    const s = await paymentScene();
    expect((await s.request('10000.01')).status).toBe(422);
    const pr = await s.request('10000.00');
    expect((await receipt(s, pr.body.data.id, { amount: '10000.01' })).status).toBe(422);
    expect(await prisma.payment.count({ where: { fileId: s.file.id } })).toBe(0);
  });

  it('does not allow sales users to confirm receipts', async () => {
    const s = await paymentScene(); const pr = await s.request('10000.00');
    const r = await api().post(`/api/payments/requests/${pr.body.data.id}/receipts`).set(s.agentAuth.h).send({ expectedVersion: 1, amount: '1000.00', paymentDate: new Date().toISOString(), method: 'CASH', treasuryAccountId: s.account.id });
    expect(r.status).toBe(403);
  });

  it('keeps translation separate from service and commission base after receipts', async () => {
    const s = await paymentScene(1000); const pr = await s.request('11000.00');
    expect((await receipt(s, pr.body.data.id, { amount: '1000.00' })).status).toBe(201);
    const file = await api().get(`/api/files/${s.file.id}`).set(s.agentAuth.h);
    expect(file.body.data.contract).toMatchObject({ serviceAmount: '10000.00', translationAmount: '1000.00', totalAmount: '11000.00', paidAmount: '1000.00', remainingAmount: '10000.00', commissionBase: '10000.00' });
  });

  it('rolls back version and contract updates when a receipt reference is duplicated', async () => {
    const s = await paymentScene(); const one = await s.request('1000.00'); const two = await s.request('1000.00');
    expect((await receipt(s, one.body.data.id, { amount: '1000.00', transactionReference: 'UNIQUE-REF' })).status).toBe(201);
    const duplicate = await receipt(s, two.body.data.id, { amount: '1000.00', transactionReference: 'UNIQUE-REF' });
    expect(duplicate.status).toBe(409);
    const req2 = await api().get(`/api/payments/requests/${two.body.data.id}`).set(s.treasuryAuth);
    expect(req2.body.data).toMatchObject({ status: 'OPEN', version: 1, payments: [] });
    expect(await prisma.payment.count({ where: { fileId: s.file.id, status: 'CONFIRMED' } })).toBe(1);
    expect((await api().get(`/api/files/${s.file.id}`).set(s.agentAuth.h)).body.data.contract.paidAmount).toBe('1000.00');
  });
});
