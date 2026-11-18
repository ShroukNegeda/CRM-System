import { Router, type Request } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.js';
import { config } from '../../common/config.js';
import { encrypt, sha256 } from '../../common/crypto.js';
import { BadRequest, NotFound, Unauthorized } from '../../common/errors.js';
import { logger } from '../../common/logger.js';
import { prisma } from '../../common/prisma.js';
import { enqueue, registerJob } from '../../common/queue.js';
import { created, noContent, ok } from '../../common/response.js';
import { actorOf, authenticate, h, requirePermission, validate } from '../../middleware/http.js';
import { applyStatus, ingestMessage } from './conversation.service.js';
import { parseMessenger, parseWhatsApp, verifySignature } from './providers.js';

// ============ Public webhooks (Meta) ============
export const webhookRouter = Router();

webhookRouter.get('/meta', h(async (req, res) => {
  const { 'hub.mode': mode, 'hub.verify_token': token, 'hub.challenge': challenge } = req.query as Record<string, string>;
  const known = token && (token === config.META_VERIFY_TOKEN || (await prisma.channelAccount.findFirst({ where: { verifyToken: token } })));
  if (mode === 'subscribe' && known) return void res.status(200).type('text/plain').send(challenge);
  res.sendStatus(403);
}));

async function receive(req: Request, provider: 'whatsapp' | 'messenger') {
  // Signature is validated on the RAW body with the Meta app secret.
  if (!verifySignature(req.rawBody, req.get('x-hub-signature-256'), config.META_APP_SECRET)) throw Unauthorized('Invalid webhook signature');
  const eventKey = `${provider}:${sha256(req.rawBody!.toString('utf8'))}`;
  try {
    const ev = await prisma.webhookEvent.create({ data: { provider, eventKey, payload: req.body } });
    enqueue('webhook', { id: ev.id }, { attempts: 3, backoffMs: 300 });
    return { accepted: true };
  } catch (e: any) {
    if (e?.code === 'P2002') return { accepted: true, duplicate: true }; // Meta retry of the same payload
    throw e;
  }
}
webhookRouter.post('/whatsapp', h(async (req, res) => ok(res, await receive(req, 'whatsapp'))));
webhookRouter.post('/messenger', h(async (req, res) => ok(res, await receive(req, 'messenger'))));

registerJob<{ id: string }>('webhook', async ({ id }) => {
  const ev = await prisma.webhookEvent.findUniqueOrThrow({ where: { id } });
  if (ev.status === 'PROCESSED') return;
  await prisma.webhookEvent.update({ where: { id }, data: { attempts: { increment: 1 } } });
  try {
    const events = ev.provider === 'whatsapp' ? parseWhatsApp(ev.payload) : parseMessenger(ev.payload);
    for (const e of events) { if (e.kind === 'message') await ingestMessage(e); else await applyStatus(e); }
    await prisma.webhookEvent.update({ where: { id }, data: { status: 'PROCESSED', processedAt: new Date(), error: null } });
  } catch (err: any) {
    logger.error({ err, id }, 'webhook processing failed');
    await prisma.webhookEvent.update({ where: { id }, data: { status: 'FAILED', error: String(err?.message ?? err).slice(0, 500) } });
    throw err; // let the queue retry / dead-letter
  }
});

// ============ Admin: channel accounts ============
export const channelsRouter = Router();
channelsRouter.use(authenticate, requirePermission('channel.manage'));
const dto = (c: any) => ({ id: c.id, channel: c.channel, displayName: c.displayName, externalId: c.externalId, wabaId: c.wabaId, teamId: c.teamId, status: c.status, lastError: c.lastError, hasToken: !!c.accessTokenEncrypted, team: c.team ? { id: c.team.id, name: c.team.name } : undefined });

channelsRouter.get('/', h(async (_req, res) => ok(res, (await prisma.channelAccount.findMany({ include: { team: true }, orderBy: { displayName: 'asc' } })).map(dto))));
channelsRouter.get('/webhook-info', h(async (_req, res) => ok(res, { callbackPaths: { verify: '/webhooks/meta', whatsapp: '/webhooks/whatsapp', messenger: '/webhooks/messenger' }, verifyTokenConfigured: !!config.META_VERIFY_TOKEN, mode: config.META_MODE })));
channelsRouter.post('/', validate({ body: z.object({ channel: z.enum(['WHATSAPP', 'MESSENGER']), displayName: z.string().min(2), externalId: z.string().min(2), wabaId: z.string().optional(), accessToken: z.string().min(5).optional(), verifyToken: z.string().optional(), teamId: z.string() }) }), h(async (req, res) => {
  const b = req.body;
  const team = await prisma.team.findUnique({ where: { id: b.teamId } });
  if (!team || team.departmentId === undefined) throw BadRequest('Unknown team');
  const row = await prisma.channelAccount.create({ data: { channel: b.channel, displayName: b.displayName, externalId: b.externalId, wabaId: b.wabaId, verifyToken: b.verifyToken, teamId: b.teamId, accessTokenEncrypted: b.accessToken ? encrypt(b.accessToken) : null }, include: { team: true } });
  await audit({ actorId: actorOf(req).id, action: 'channel.create', entityType: 'ChannelAccount', entityId: row.id, after: dto(row), req });
  created(res, dto(row));
}));
channelsRouter.patch('/:id', validate({ body: z.object({ displayName: z.string().min(2).optional(), teamId: z.string().optional(), accessToken: z.string().min(5).optional(), status: z.enum(['ACTIVE', 'DISABLED']).optional() }) }), h(async (req, res) => {
  const id = String(req.params.id);
  const before = await prisma.channelAccount.findUnique({ where: { id } });
  if (!before) throw NotFound();
  const { accessToken, ...rest } = req.body;
  const row = await prisma.channelAccount.update({ where: { id }, data: { ...rest, ...(accessToken ? { accessTokenEncrypted: encrypt(accessToken), status: 'ACTIVE', lastError: null } : {}) }, include: { team: true } });
  await audit({ actorId: actorOf(req).id, action: 'channel.update', entityType: 'ChannelAccount', entityId: id, before: dto(before), after: dto(row), req });
  ok(res, dto(row));
}));
channelsRouter.post('/:id/test', h(async (req, res) => {
  const c = await prisma.channelAccount.findUnique({ where: { id: String(req.params.id) } });
  if (!c) throw NotFound();
  if (config.META_MODE === 'mock') return ok(res, { ok: true, mode: 'mock' });
  const r = await fetch(`https://graph.facebook.com/${config.META_GRAPH_VERSION}/${c.externalId}`, { headers: { Authorization: `Bearer ${(await import('../../common/crypto.js')).decrypt(c.accessTokenEncrypted!)}` } });
  ok(res, { ok: r.ok, status: r.status });
}));
// failed webhook events (dead letters) + manual retry
channelsRouter.get('/webhook-events/failed', h(async (_req, res) => ok(res, await prisma.webhookEvent.findMany({ where: { status: 'FAILED' }, orderBy: { receivedAt: 'desc' }, take: 100, select: { id: true, provider: true, error: true, attempts: true, receivedAt: true } }))));
channelsRouter.post('/webhook-events/:id/retry', h(async (req, res) => {
  const ev = await prisma.webhookEvent.findUnique({ where: { id: String(req.params.id) } });
  if (!ev) throw NotFound();
  await prisma.webhookEvent.update({ where: { id: ev.id }, data: { status: 'RECEIVED' } });
  enqueue('webhook', { id: ev.id });
  noContent(res);
}));
