import { beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/common/config.js';
import { prisma } from '../src/common/prisma.js';
import { drainQueue } from '../src/common/queue.js';
import { MockProvider } from '../src/modules/channels/providers.js';
import { setSetting } from '../src/common/settings.js';
import { api, as, auth, fbText, findRawPhones, mkChannel, mkSalesTeam, mkUser, postWebhook, resetDb, superToken, waStatus, waText } from './helpers.js';

beforeEach(resetDb);
const PHONE_A = '01012345678', PHONE_B = '01198765432';

async function twoTeams() {
  const A = await mkSalesTeam('A', 2); const B = await mkSalesTeam('B', 2);
  await mkChannel(A.team.id, 'MESSENGER', 'PAGE_A'); await mkChannel(B.team.id, 'MESSENGER', 'PAGE_B');
  await mkChannel(A.team.id, 'WHATSAPP', 'WA_A'); await mkChannel(B.team.id, 'WHATSAPP', 'WA_B');
  return { A, B };
}

describe('webhooks', () => {
  it('verifies the dedicated WhatsApp callback and rejects missing or incorrect handshake parameters', async () => {
    const original = config.WHATSAPP_VERIFY_TOKEN;
    config.WHATSAPP_VERIFY_TOKEN = 'verify-whatsapp-test';
    try {
      const valid = await api().get('/api/webhooks/meta/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-whatsapp-test', 'hub.challenge': 'wa-challenge' });
      expect(valid.status).toBe(200); expect(valid.text).toBe('wa-challenge'); expect(valid.headers['content-type']).toMatch(/text\/plain/);
      expect((await api().get('/api/webhooks/meta/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': 'x' })).status).toBe(403);
      expect((await api().get('/api/webhooks/meta/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-whatsapp-test' })).status).toBe(403);
      expect((await api().get('/api/webhooks/meta/whatsapp').query({ 'hub.verify_token': 'verify-whatsapp-test', 'hub.challenge': 'x' })).status).toBe(403);
    } finally { config.WHATSAPP_VERIFY_TOKEN = original; }
  });
  it('verifies the subscription handshake', async () => {
    expect((await api().get('/webhooks/meta').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '12345' })).text).toBe('12345');
    expect((await api().get('/webhooks/meta').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' })).status).toBe(403);
  });
  it('rejects a bad signature and stores nothing', async () => {
    await twoTeams();
    const r = await postWebhook('whatsapp', waText('WA_A', PHONE_A, 'wamid.1', 'hi'), { badSig: true });
    expect(r.status).toBe(401);
    expect(await prisma.conversation.count()).toBe(0); expect(await prisma.webhookEvent.count()).toBe(0);
  });
  it('acknowledges a signed WhatsApp delivery through the dedicated callback and integrates message, Inbox, and Lead', async () => {
    const { A } = await twoTeams();
    const r = await postWebhook('whatsapp', waText('WA_A', PHONE_A, 'wamid.dedicated', 'Hello from WhatsApp'));
    expect(r.status).toBe(200);
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { channelAccountId_externalContactId: { channelAccountId: (await prisma.channelAccount.findUniqueOrThrow({ where: { channel_externalId: { channel: 'WHATSAPP', externalId: 'WA_A' } } })).id, externalContactId: PHONE_A } }, include: { messages: true, lead: true } });
    expect(conv.teamId).toBe(A.team.id); expect(conv.messages).toHaveLength(1); expect(conv.messages[0].externalMessageId).toBe('wamid.dedicated'); expect(conv.lead).not.toBeNull();
  });
  it('is idempotent: the same payload twice (Meta retry) creates one message / one lead', async () => {
    await twoTeams();
    const p = waText('WA_A', PHONE_A, 'wamid.1', 'hello');
    await postWebhook('whatsapp', p); const second = await postWebhook('whatsapp', p);
    expect(second.body.data.duplicate).toBe(true);
    expect(await prisma.message.count()).toBe(1); expect(await prisma.lead.count()).toBe(1);
  });
  it('same message id arriving in a different payload is still de-duplicated', async () => {
    await twoTeams();
    await postWebhook('whatsapp', waText('WA_A', PHONE_A, 'wamid.1', 'hello', 'C', 1000));
    await postWebhook('whatsapp', waText('WA_A', PHONE_A, 'wamid.1', 'hello', 'C', 2000));
    expect(await prisma.message.count()).toBe(1);
  });
  it('page A messages go to team A, page B messages to team B; repeated messages reuse the conversation & lead', async () => {
    const { A, B } = await twoTeams();
    await postWebhook('messenger', fbText('PAGE_A', 'psid1', 'm1', 'from A'));
    await postWebhook('messenger', fbText('PAGE_B', 'psid2', 'm2', 'from B'));
    await postWebhook('messenger', fbText('PAGE_A', 'psid1', 'm3', 'again from A'));
    const convs = await prisma.conversation.findMany({ include: { messages: true } });
    expect(convs.length).toBe(2);
    expect(convs.find((c) => c.externalContactId === 'psid1')!.teamId).toBe(A.team.id);
    expect(convs.find((c) => c.externalContactId === 'psid1')!.messages.length).toBe(2);
    expect(convs.find((c) => c.externalContactId === 'psid2')!.teamId).toBe(B.team.id);
    expect(await prisma.lead.count()).toBe(2);
  });
  it('ignores events for unknown / disabled channels', async () => {
    await twoTeams();
    await postWebhook('messenger', fbText('UNKNOWN_PAGE', 'x', 'm1', 'hi'));
    expect(await prisma.conversation.count()).toBe(0);
  });
  it('updates delivery status forward only', async () => {
    await twoTeams();
    await postWebhook('whatsapp', waText('WA_A', PHONE_A, 'wamid.in', 'hi'));
    const conv = await prisma.conversation.findFirstOrThrow();
    const out = await prisma.message.create({ data: { conversationId: conv.id, direction: 'OUTBOUND', body: 'x', externalMessageId: 'wamid.out', deliveryStatus: 'SENT' } });
    await postWebhook('whatsapp', waStatus('WA_A', 'wamid.out', 'read'));
    await postWebhook('whatsapp', waStatus('WA_A', 'wamid.out', 'delivered')); // late, must not go backwards
    expect((await prisma.message.findUniqueOrThrow({ where: { id: out.id } })).deliveryStatus).toBe('READ');
  });
});

describe('assignment', () => {
  it('round-robins between ONLINE agents only and queues when nobody is online', async () => {
    const { A } = await twoTeams();
    await prisma.user.update({ where: { id: A.agents[1].id }, data: { presence: 'OFFLINE' } });
    await postWebhook('messenger', fbText('PAGE_A', 'p1', 'm1', 'hi'));
    await postWebhook('messenger', fbText('PAGE_A', 'p2', 'm2', 'hi'));
    expect((await prisma.conversation.findMany()).every((c) => c.assigneeId === A.agents[0].id)).toBe(true);
    await prisma.user.updateMany({ where: { teamId: A.team.id }, data: { presence: 'OFFLINE' } });
    await postWebhook('messenger', fbText('PAGE_A', 'p3', 'm3', 'hi'));
    expect((await prisma.conversation.findFirstOrThrow({ where: { externalContactId: 'p3' } })).assigneeId).toBeNull();
  });
  it('alternates fairly across online agents', async () => {
    const { A } = await twoTeams();
    for (let i = 0; i < 4; i++) await postWebhook('messenger', fbText('PAGE_A', `p${i}`, `m${i}`, 'hi'));
    const counts = await prisma.conversation.groupBy({ by: ['assigneeId'], _count: true });
    expect(counts.map((c) => c._count).sort()).toEqual([2, 2]);
    expect(counts.map((c) => c.assigneeId).sort()).toEqual(A.agents.map((a) => a.id).sort());
  });
  it('queued chats are handed out when an agent comes online', async () => {
    const { A } = await twoTeams();
    await prisma.user.updateMany({ where: { teamId: A.team.id }, data: { presence: 'OFFLINE' } });
    await postWebhook('messenger', fbText('PAGE_A', 'p1', 'm1', 'hi'));
    expect((await prisma.conversation.findFirstOrThrow()).assigneeId).toBeNull();
    const { setPresence } = await import('../src/modules/presence/presence.service.js');
    await setPresence(A.agents[0].id, 'ONLINE');
    await new Promise((r) => setTimeout(r, 300));
    expect((await prisma.conversation.findFirstOrThrow()).assigneeId).toBe(A.agents[0].id);
  });
  it('writes assignment history', async () => {
    await twoTeams(); await postWebhook('messenger', fbText('PAGE_A', 'p1', 'm1', 'hi'));
    expect(await prisma.conversationAssignmentHistory.count()).toBe(1);
  });
});

describe('TEAM ISOLATION + PHONE PRIVACY', () => {
  async function setup() {
    const { A, B } = await twoTeams();
    await postWebhook('whatsapp', waText('WA_A', PHONE_A, 'wamid.a', 'hello from A customer', 'Customer A'));
    await postWebhook('whatsapp', waText('WA_B', PHONE_B, 'wamid.b', 'hello from B customer', 'Customer B'));
    const convA = await prisma.conversation.findFirstOrThrow({ where: { teamId: A.team.id } });
    const convB = await prisma.conversation.findFirstOrThrow({ where: { teamId: B.team.id } });
    return { A, B, convA, convB };
  }
  it('team A can never see team B conversations (list, get, messages, notes, send) — 404, not 403', async () => {
    const { A, convB, convA } = await setup();
    const leaderA = await as(A.leader); const agentA = await as(A.agents.find((a) => a.id === convA.assigneeId) ?? A.agents[0]);
    for (const who of [leaderA, agentA]) {
      const list = await api().get('/api/conversations').set(who.h);
      expect(list.body.data.map((c: any) => c.id)).not.toContain(convB.id);
      expect((await api().get(`/api/conversations/${convB.id}`).set(who.h)).status).toBe(404);
      expect((await api().get(`/api/conversations/${convB.id}/messages`).set(who.h)).status).toBe(404);
      expect((await api().get(`/api/conversations/${convB.id}/notes`).set(who.h)).status).toBe(404);
      expect((await api().post(`/api/conversations/${convB.id}/messages`).set(who.h).send({ text: 'x' })).status).toBe(404);
      expect((await api().post(`/api/conversations/${convB.id}/notes`).set(who.h).send({ body: 'x' })).status).toBe(404);
    }
    expect(MockProvider.sent.length).toBe(0);
  });
  it('an agent only sees chats assigned to him; the leader sees the whole team', async () => {
    const { A, convA } = await setup();
    const other = A.agents.find((a) => a.id !== convA.assigneeId)!;
    expect((await api().get('/api/conversations').set((await as(other)).h)).body.data.length).toBe(0);
    expect((await api().get(`/api/conversations/${convA.id}`).set((await as(other)).h)).status).toBe(404);
    expect((await api().get('/api/conversations').set((await as(A.leader)).h)).body.data.length).toBe(1);
  });
  it('agents see the phone masked (first 3 + last 2); leaders see it in full within their team; Super Admin sees all', async () => {
    const { A, B, convA } = await setup();
    const agent = A.agents.find((a) => a.id === convA.assigneeId)!;
    const asAgent = await api().get(`/api/conversations/${convA.id}`).set((await as(agent)).h);
    expect(asAgent.body.data.phone).toBe('010******78');
    const asLeader = await api().get(`/api/conversations/${convA.id}`).set((await as(A.leader)).h);
    expect(asLeader.body.data.phone).toBe(PHONE_A);
    const asAdmin = await api().get(`/api/conversations/${convA.id}`).set(auth(await superToken()));
    expect(asAdmin.body.data.phone).toBe(PHONE_A);
    // leader B has full-number rights ONLY inside team B
    expect((await api().get(`/api/conversations/${convA.id}`).set((await as(B.leader)).h)).status).toBe(404);
  });
  it('NO response for an agent ever contains an unmasked phone (response scanner)', async () => {
    const { A, convA } = await setup();
    const agent = A.agents.find((a) => a.id === convA.assigneeId)!; const { h } = await as(agent);
    // build up data around the customer: file, task, note
    await api().post(`/api/conversations/${convA.id}/notes`).set(h).send({ body: 'internal' });
    const file = await api().post('/api/files').set(h).send({ conversationId: convA.id, serviceType: 'Visa', serviceAmount: 1000, paidAmount: 0 });
    expect(file.status).toBe(201);
    const urls = ['/api/conversations', `/api/conversations/${convA.id}`, `/api/conversations/${convA.id}/messages`, `/api/conversations/${convA.id}/notes`, '/api/leads', '/api/customers', '/api/files', `/api/files/${file.body.data.id}`, '/api/notifications', '/api/tasks'];
    for (const u of urls) {
      const r = await api().get(u).set(h);
      expect(r.status, u).toBe(200);
      expect(findRawPhones(r.body, [PHONE_A, PHONE_B, '1012345678', '+201012345678']), `raw phone leaked in ${u}`).toEqual([]);
    }
    const cust = await api().get('/api/customers').set(h);
    expect(cust.body.data[0].phone).toBe('010******78');
  });
  it('searching by full phone works through the hash but still returns masked values', async () => {
    const { A, convA } = await setup();
    const agent = A.agents.find((a) => a.id === convA.assigneeId)!;
    const r = await api().get('/api/conversations').query({ search: PHONE_A }).set((await as(agent)).h);
    expect(r.body.data.length).toBe(1); expect(r.body.data[0].phone).toBe('010******78');
  });
  it('the stored phone is encrypted at rest', async () => {
    await setup();
    const c = await prisma.conversation.findFirstOrThrow();
    expect(c.contactPhoneEnc).not.toContain(PHONE_A); expect(c.contactPhoneEnc).toBeTruthy();
  });
  it('a user from another department (ops) cannot read sales conversations at all', async () => {
    const { convA } = await setup();
    const ops = await mkUser('Operations Agent'); const { h } = await as(ops);
    expect((await api().get(`/api/conversations/${convA.id}`).set(h)).status).toBe(404);
    expect((await api().get('/api/conversations').set(h)).body.data).toEqual([]);
  });
  it('a per-user DENY override removes a permission, an ALLOW grants one (and is audited)', async () => {
    const { A, convA } = await setup(); const admin = await superToken();
    const agent = A.agents.find((a) => a.id === convA.assigneeId)!; const { h } = await as(agent);
    expect((await api().post(`/api/conversations/${convA.id}/messages`).set(h).send({ text: 'hi' })).status).toBe(201);
    await api().put(`/api/rbac/users/${agent.id}/permissions/conversation.reply`).set(auth(admin)).send({ effect: 'DENY' });
    expect((await api().post(`/api/conversations/${convA.id}/messages`).set(h).send({ text: 'hi' })).status).toBe(403);
    await api().put(`/api/rbac/users/${agent.id}/permissions/customer.phone.reveal.team`).set(auth(admin)).send({ effect: 'ALLOW' });
    expect((await api().get(`/api/conversations/${convA.id}`).set(h)).body.data.phone).toBe(PHONE_A);
    expect(await prisma.auditLog.count({ where: { action: 'permission.override_set' } })).toBe(2);
  });
});

describe('replying, notes, help requests', () => {
  async function chat() {
    const { A } = await twoTeams();
    await postWebhook('whatsapp', waText('WA_A', PHONE_A, 'wamid.a', 'hello'));
    const conv = await prisma.conversation.findFirstOrThrow();
    const agent = A.agents.find((a) => a.id === conv.assigneeId)!;
    return { A, conv, agent, ...(await as(agent)) };
  }
  it('sends text through the provider, records first-response time, enforces the 24h window', async () => {
    const { conv, h } = await chat();
    const r = await api().post(`/api/conversations/${conv.id}/messages`).set(h).send({ text: 'Welcome' });
    expect(r.status).toBe(201); expect(r.body.data.deliveryStatus).toBe('SENT');
    expect(MockProvider.sent.at(-1)?.text).toBe('Welcome'); expect(MockProvider.sent.at(-1)?.to).toBe(PHONE_A);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } })).firstResponseAt).not.toBeNull();
    await prisma.conversation.update({ where: { id: conv.id }, data: { lastInboundAt: new Date(Date.now() - 25 * 3600 * 1000) } });
    const closed = await api().post(`/api/conversations/${conv.id}/messages`).set(h).send({ text: 'late' });
    expect(closed.status).toBe(422); expect(closed.body.error.code).toBe('WINDOW_CLOSED');
    expect((await api().post(`/api/conversations/${conv.id}/messages/template`).set(h).send({ name: 'follow_up', language: 'ar' })).status).toBe(201);
  });
  it('a provider failure is recorded as FAILED (not lost)', async () => {
    const { conv, h } = await chat(); MockProvider.failNext = 'META_131047';
    const r = await api().post(`/api/conversations/${conv.id}/messages`).set(h).send({ text: 'x' });
    expect(r.status).toBe(201); expect(r.body.data.deliveryStatus).toBe('FAILED'); expect(r.body.data.errorCode).toBe('META_131047');
  });
  it('uploads and serves media through signed, expiring links only', async () => {
    const { conv, h } = await chat();
    const r = await api().post(`/api/conversations/${conv.id}/messages/media`).set(h).attach('file', Buffer.from('%PDF-1.4 test'), { filename: 'passport.pdf', contentType: 'application/pdf' });
    expect(r.status).toBe(201);
    const url = r.body.data.attachments[0].url as string;
    const file = await api().get(url);
    expect(file.status).toBe(200); expect(file.headers['content-type']).toContain('application/pdf');
    expect((await api().get('/api/media/not-a-token')).status).toBe(404);
    const bad = await api().post(`/api/conversations/${conv.id}/messages/media`).set(h).attach('file', Buffer.from('MZ...'), { filename: 'virus.exe', contentType: 'application/x-msdownload' });
    expect(bad.status).toBe(400);
  });
  it('internal notes are visible to staff but are NEVER sent to the customer', async () => {
    const { A, conv, h } = await chat();
    const n = await api().post(`/api/conversations/${conv.id}/notes`).set((await as(A.leader)).h).send({ body: 'Customer is difficult — handle with care' });
    expect(n.status).toBe(201);
    const notes = await api().get(`/api/conversations/${conv.id}/notes`).set(h);
    expect(notes.body.data[0].body).toMatch(/difficult/);
    const msgs = await api().get(`/api/conversations/${conv.id}/messages`).set(h);
    expect(JSON.stringify(msgs.body)).not.toMatch(/difficult/);
    await api().post(`/api/conversations/${conv.id}/messages`).set(h).send({ text: 'Hello!' });
    expect(MockProvider.sent.every((m) => !String(m.text).includes('difficult'))).toBe(true);
    expect(await prisma.message.count({ where: { body: { contains: 'difficult' } } })).toBe(0);
  });
  it('help request: escalates to the leader, notifies him, starts an SLA timer; leader can take over', async () => {
    const { A, conv, h } = await chat();
    const r = await api().post(`/api/conversations/${conv.id}/help-request`).set(h).send({ note: 'Customer asks about a special case' });
    expect(r.status).toBe(201);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } })).isEscalated).toBe(true);
    expect(await prisma.notification.count({ where: { userId: A.leader.id, type: 'help.requested' } })).toBe(1);
    expect(await prisma.slaTimer.count({ where: { type: 'HELP_REQUEST', status: 'RUNNING' } })).toBe(1);
    const lh = (await as(A.leader)).h;
    expect((await api().get('/api/help-requests').set(lh)).body.data.length).toBe(1);
    expect((await api().post(`/api/help-requests/${r.body.data.id}/accept`).set(lh).send({ takeOver: true })).status).toBe(204);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } })).assigneeId).toBe(A.leader.id);
    expect((await api().post(`/api/help-requests/${r.body.data.id}/resolve`).set(lh).send({})).status).toBe(204);
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } })).isEscalated).toBe(false);
  });
  it('potential / not potential flag syncs to the lead and filters the list', async () => {
    const { conv, h } = await chat();
    expect((await api().patch(`/api/conversations/${conv.id}/qualification`).set(h).send({ qualification: 'POTENTIAL' })).status).toBe(200);
    expect((await prisma.lead.findFirstOrThrow()).qualification).toBe('POTENTIAL');
    expect((await api().get('/api/conversations').query({ qualification: 'POTENTIAL' }).set(h)).body.data.length).toBe(1);
    expect((await api().get('/api/conversations').query({ qualification: 'NOT_POTENTIAL' }).set(h)).body.data.length).toBe(0);
  });
  it('only a leader can reassign a chat, and only inside the team; history is written', async () => {
    const { A, conv, agent, h } = await chat();
    const other = A.agents.find((a) => a.id !== agent.id)!;
    expect((await api().post(`/api/conversations/${conv.id}/assign`).set(h).send({ userId: other.id })).status).toBe(403);
    const lh = (await as(A.leader)).h;
    expect((await api().post(`/api/conversations/${conv.id}/assign`).set(lh).send({ userId: other.id })).status).toBe(204);
    const outsider = await mkUser('Sales Agent');
    expect((await api().post(`/api/conversations/${conv.id}/assign`).set(lh).send({ userId: outsider.id })).status).toBe(403);
    expect(await prisma.conversationAssignmentHistory.count({ where: { conversationId: conv.id } })).toBe(2);
  });
  it('leader presence board shows status, open chats and flags slow responders', async () => {
    const { A, conv, agent, h } = await chat();
    await api().post(`/api/conversations/${conv.id}/messages`).set(h).send({ text: 'hi' });
    await prisma.conversation.update({ where: { id: conv.id }, data: { createdAt: new Date(Date.now() - 3600 * 1000) } });
    await setSetting('slow_responder_seconds', 60);
    const board = await api().get('/api/presence/team').set((await as(A.leader)).h);
    const me = board.body.data.find((m: any) => m.id === agent.id);
    expect(me.openChats).toBe(1); expect(me.avgFirstResponseSeconds).toBeGreaterThan(3000); expect(me.isSlow).toBe(true); expect(me.lastReplyAt).not.toBeNull();
    expect((await api().get('/api/presence/team').set(h)).status).toBe(403);
  });
});
