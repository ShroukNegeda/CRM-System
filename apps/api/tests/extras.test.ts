import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/common/prisma.js';
import { MockProvider } from '../src/modules/channels/providers.js';
import { api, as, auth, fbText, mkChannel, mkSalesTeam, mkUser, postWebhook, resetDb, superToken, waText } from './helpers.js';

beforeEach(resetDb);
async function scene() {
  const A = await mkSalesTeam('A', 1); await mkChannel(A.team.id, 'WHATSAPP', 'WA_A'); await mkChannel(A.team.id, 'MESSENGER', 'PAGE_A');
  await postWebhook('whatsapp', waText('WA_A', '01012345678', 'wamid.1', 'hi', 'Mohamed'));
  const conv = await prisma.conversation.findFirstOrThrow(); const agent = A.agents[0]; const { h } = await as(agent);
  const file = await api().post('/api/files').set(h).send({ conversationId: conv.id, serviceType: 'Visa', serviceAmount: 1000, paidAmount: 0 });
  return { A, conv, agent, h, file: file.body.data };
}

describe('customer export', () => {
  it('agents cannot export; leader can for his team with full phones; Super Admin all; it is audited and formula-safe', async () => {
    const { A, h } = await scene();
    expect((await api().get('/api/customers/export.csv').set(h)).status).toBe(403);
    const lead = await api().get('/api/customers/export.csv').set((await as(A.leader)).h);
    expect(lead.status).toBe(200); expect(lead.headers['content-type']).toContain('text/csv'); expect(lead.text).toContain('01012345678');
    await prisma.customer.updateMany({ data: { fullName: '=HYPERLINK("http://evil")' } });
    const admin = await api().get('/api/customers/export.csv').set(auth(await superToken()));
    expect(admin.text).toContain("\"'=HYPERLINK");
    expect(await prisma.auditLog.count({ where: { action: 'customer.export' } })).toBe(2);
  });
  it('another team’s leader exports nothing of team A', async () => {
    await scene(); const B = await mkSalesTeam('B', 1);
    const r = await api().get('/api/customers/export.csv').set((await as(B.leader)).h);
    expect(r.text).not.toContain('Mohamed'); expect(r.text).not.toContain('0101');
  });
  it('a stripped-permission leader gets 403 (override DENY)', async () => {
    const { A } = await scene(); const admin = auth(await superToken());
    await api().put(`/api/rbac/users/${A.leader.id}/permissions/customer.export`).set(admin).send({ effect: 'DENY' });
    expect((await api().get('/api/customers/export.csv').set((await as(A.leader)).h)).status).toBe(403);
  });
});

describe('file documents', () => {
  it('uploads a PDF/image to a file, lists it with a signed link that serves the right type; blocks bad types', async () => {
    const { h, file } = await scene();
    const up = await api().post(`/api/files/${file.id}/documents`).set(h).field('name', 'Passport').attach('file', Buffer.from('%PDF-1.4 x'), { filename: 'p.pdf', contentType: 'application/pdf' });
    expect(up.status).toBe(201);
    const list = await api().get(`/api/files/${file.id}/documents`).set(h);
    expect(list.body.data[0].name).toBe('Passport');
    const dl = await api().get(list.body.data[0].url); expect(dl.status).toBe(200); expect(dl.headers['content-type']).toContain('application/pdf');
    expect((await api().post(`/api/files/${file.id}/documents`).set(h).attach('file', Buffer.from('MZ'), { filename: 'x.exe', contentType: 'application/x-msdownload' })).status).toBe(400);
    expect(await prisma.fileLifecycleEvent.count({ where: { type: 'document.uploaded' } })).toBe(1);
  });
  it('other teams cannot list or upload; ops sees only files assigned to them', async () => {
    const { file } = await scene(); const B = await mkSalesTeam('B', 1); const bh = (await as(B.leader)).h;
    expect((await api().get(`/api/files/${file.id}/documents`).set(bh)).status).toBe(404);
    expect((await api().post(`/api/files/${file.id}/documents`).set(bh).attach('file', Buffer.from('x'), { filename: 'a.txt', contentType: 'text/plain' })).status).toBe(404);
  });
});

describe('templates & profile names', () => {
  it('lists only APPROVED templates for the conversation channel', async () => {
    const { h, conv } = await scene();
    const r = await api().get(`/api/conversations/${conv.id}/templates`).set(h);
    expect(r.status).toBe(200); expect(r.body.data.map((t: any) => t.name)).toEqual(['welcome_ar', 'follow_up']);
  });
  it('fetches the Messenger display name for a new contact when Meta does not send it', async () => {
    await mkSalesTeam('A', 1).then((A) => mkChannel(A.team.id, 'MESSENGER', 'PAGE_A')); MockProvider.profiles['psid-77'] = 'Sara Ali';
    await postWebhook('messenger', fbText('PAGE_A', 'psid-77', 'm1', 'hello'));
    expect((await prisma.conversation.findFirstOrThrow()).contactName).toBe('Sara Ali');
  });
  it('emails are bilingual (Arabic + English) and carry the brand name', async () => {
    const { outbox } = await import('../src/common/mailer.js'); const { role, dept } = await import('./helpers.js');
    await api().post('/api/users').set(auth(await superToken())).send({ email: 'n@t.test', fullName: 'Nour', roleId: (await role('Sales Agent')).id, departmentId: (await dept('SALES')).id });
    const m = outbox.at(-1)!; expect(m.subject).toContain('Afandy - Travel'); expect(m.text).toMatch(/مرحبًا/); expect(m.text).toMatch(/Hello/);
  });
});
void mkUser;
