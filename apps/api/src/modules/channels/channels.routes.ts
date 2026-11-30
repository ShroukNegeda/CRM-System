import { Router, type Request } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.js';
import { config } from '../../common/config.js';
import { encrypt, sha256 } from '../../common/crypto.js';
import { AppError, BadRequest, NotFound, Unauthorized } from '../../common/errors.js';
import { logger } from '../../common/logger.js';
import { prisma } from '../../common/prisma.js';
import { enqueue, registerJob } from '../../common/queue.js';
import { created, noContent, ok } from '../../common/response.js';
import { actorOf, authenticate, h, requirePermission, validate } from '../../middleware/http.js';
import { applyStatus, ingestMessage } from './conversation.service.js';
import { channelWebhookInfo, graph, parseMessenger, parseWhatsApp, providerForWebhookObject, verifySignature, webhookVerifyTokenConfigured, whatsappVerificationChallenge } from './providers.js';

// ============ Public webhooks (Meta) ============
export const webhookRouter = Router();
export const whatsappWebhookRouter = Router();
const scheduledWebhookIds = new Set<string>();
function scheduleWebhook(id: string) {
  if (scheduledWebhookIds.has(id)) return;
  scheduledWebhookIds.add(id);
  enqueue('webhook', { id }, { attempts: 3, backoffMs: 300 });
}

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
  let ev: { id: string };
  try {
    ev = await prisma.webhookEvent.create({ data: { provider, eventKey, payload: req.body } });
  } catch (e: any) {
    if (e?.code === 'P2002') {
      // In inline mode, a Meta retry must finish a previously accepted but
      // unfinished durable event rather than acknowledging it as a duplicate.
      if (config.WEBHOOK_PROCESSING_MODE === 'inline') {
        const prior = await prisma.webhookEvent.findUnique({ where: { eventKey } });
        if (!prior) throw e;
        if (prior.status === 'PROCESSED') return { accepted: true, duplicate: true };
        await processWebhookEvent(prior.id, true);
        return { accepted: true, duplicate: true };
      }
      return { accepted: true, duplicate: true }; // Preserve queued Production behavior.
    }
    throw e;
  }
  if (config.WEBHOOK_PROCESSING_MODE === 'inline') await processWebhookEvent(ev.id, true);
  else scheduleWebhook(ev.id);
  return { accepted: true };
}
// Dedicated WhatsApp Cloud API callback. Messenger continues using the existing shared callback.
whatsappWebhookRouter.get('/meta/whatsapp', h(async (req, res) => {
  const challenge = whatsappVerificationChallenge(
    req.query['hub.mode'], req.query['hub.verify_token'], req.query['hub.challenge'], config.WHATSAPP_VERIFY_TOKEN,
  );
  if (challenge !== null) return void res.status(200).type('text/plain').send(challenge);
  res.sendStatus(403);
}));
whatsappWebhookRouter.post('/meta/whatsapp', h(async (req, res) => {
  if (req.body?.object !== 'whatsapp_business_account') throw BadRequest('Unsupported WhatsApp webhook object');
  ok(res, await receive(req, 'whatsapp'));
}));
webhookRouter.post('/whatsapp', h(async (req, res) => ok(res, await receive(req, 'whatsapp'))));
webhookRouter.post('/messenger', h(async (req, res) => ok(res, await receive(req, 'messenger'))));
// Meta uses one callback URL for both GET verification and POST event delivery.
webhookRouter.post('/meta', h(async (req, res) => {
  const provider = providerForWebhookObject(req.body?.object);
  if (!provider) throw BadRequest('Unsupported Meta webhook object');
  ok(res, await receive(req, provider));
}));

async function processWebhookEvent(id: string, failIfBusy = false) {
  // Claim atomically so duplicate deliveries cannot process the same event at
  // the same time. Queued production recovery is handled by the poller below;
  // inline test mode reclaims only after the Hostinger request window elapsed.
  const claim = await prisma.webhookEvent.updateMany({
    where: failIfBusy
      ? { id, OR: [
          { status: { in: ['RECEIVED', 'FAILED'] } },
          // The managed host can terminate a request at 120 seconds. Reclaim
          // an abandoned inline lease only after that request window elapsed.
          { status: 'PROCESSING', processingAt: { lt: new Date(Date.now() - 125_000) } },
        ] }
      : { id, status: { in: ['RECEIVED', 'FAILED'] } },
    data: { status: 'PROCESSING', processingAt: new Date(), attempts: { increment: 1 } },
  });
  if (!claim.count) {
    scheduledWebhookIds.delete(id);
    const current = await prisma.webhookEvent.findUnique({ where: { id }, select: { status: true } });
    if (current?.status === 'PROCESSED') return;
    if (failIfBusy) throw new AppError(503, 'WEBHOOK_PROCESSING', 'Webhook event is still being processed; retry delivery');
    return;
  }
  try {
    const ev = await prisma.webhookEvent.findUniqueOrThrow({ where: { id } });
    const events = ev.provider === 'whatsapp' ? parseWhatsApp(ev.payload) : parseMessenger(ev.payload);
    for (const e of events) { if (e.kind === 'message') await ingestMessage(e); else await applyStatus(e); }
    await prisma.webhookEvent.update({ where: { id }, data: { status: 'PROCESSED', processingAt: null, processedAt: new Date(), error: null } });
  } catch (err: any) {
    logger.error({ err, id }, 'webhook processing failed');
    await prisma.webhookEvent.update({ where: { id }, data: { status: 'FAILED', processingAt: null, error: String(err?.message ?? err).slice(0, 500) } });
    throw err;
  } finally {
    scheduledWebhookIds.delete(id);
  }
}

registerJob<{ id: string }>('webhook', async ({ id }) => processWebhookEvent(id));

// The in-process queue is intentionally lightweight. Persisted RECEIVED events
// are picked up after restart, while stale PROCESSING rows recover from crashes.
if (config.WEBHOOK_PROCESSING_MODE === 'queued') {
  const webhookPoller = setInterval(() => {
    void (async () => {
      const staleBefore = new Date(Date.now() - 60_000);
      const rows = await prisma.webhookEvent.findMany({
        where: { OR: [{ status: 'RECEIVED' }, { status: 'PROCESSING', processingAt: { lt: staleBefore } }] },
        orderBy: { receivedAt: 'asc' }, take: 50, select: { id: true },
      });
      await prisma.webhookEvent.updateMany({
        where: { status: 'PROCESSING', processingAt: { lt: staleBefore } },
        data: { status: 'RECEIVED', processingAt: null },
      });
      for (const row of rows) if (row) scheduleWebhook(row.id);
    })().catch((err) => logger.error({ err }, 'webhook recovery scan failed'));
  }, 5_000);
  webhookPoller.unref();
}

// ============ Admin: channel accounts ============
export const channelsRouter = Router();
channelsRouter.use(authenticate, requirePermission('channel.manage'));
const dto = (c: any) => ({ id: c.id, channel: c.channel, displayName: c.displayName, externalId: c.externalId, wabaId: c.wabaId, teamId: c.teamId, status: c.status, lastError: c.lastError, hasToken: !!c.accessTokenEncrypted, hasVerifyToken: webhookVerifyTokenConfigured(c.channel, c.verifyToken, config.META_VERIFY_TOKEN, config.WHATSAPP_VERIFY_TOKEN), team: c.team ? { id: c.team.id, name: c.team.name } : undefined });

channelsRouter.get('/', h(async (_req, res) => ok(res, (await prisma.channelAccount.findMany({ include: { team: true }, orderBy: { displayName: 'asc' } })).map(dto))));
channelsRouter.get('/webhook-info', h(async (_req, res) => ok(res, channelWebhookInfo({ webhookUrl: config.META_WEBHOOK_URL, metaVerifyToken: config.META_VERIFY_TOKEN, whatsappVerifyToken: config.WHATSAPP_VERIFY_TOKEN, appSecret: config.META_APP_SECRET, appId: config.META_APP_ID, graphVersion: config.META_GRAPH_VERSION, mode: config.META_MODE }))));
channelsRouter.post('/', validate({ body: z.object({ channel: z.enum(['WHATSAPP', 'MESSENGER']), displayName: z.string().min(2), externalId: z.string().min(2), wabaId: z.string().optional(), accessToken: z.string().min(5).optional(), verifyToken: z.string().optional(), teamId: z.string() }).superRefine((v, ctx) => { if (v.channel === 'WHATSAPP' && !v.wabaId) ctx.addIssue({ code: 'custom', message: 'WABA ID is required for WhatsApp', path: ['wabaId'] }); }) }), h(async (req, res) => {
  const b = req.body;
  const team = await prisma.team.findUnique({ where: { id: b.teamId } });
  if (!team || team.departmentId === undefined) throw BadRequest('Unknown team');
  const row = await prisma.channelAccount.create({ data: { channel: b.channel, displayName: b.displayName, externalId: b.externalId, wabaId: b.wabaId, verifyToken: b.verifyToken, teamId: b.teamId, status: 'NEEDS_ATTENTION', accessTokenEncrypted: b.accessToken ? encrypt(b.accessToken) : null }, include: { team: true } });
  await audit({ actorId: actorOf(req).id, action: 'channel.create', entityType: 'ChannelAccount', entityId: row.id, after: dto(row), req });
  created(res, dto(row));
}));
channelsRouter.patch('/:id', validate({ body: z.object({ displayName: z.string().min(2).optional(), externalId: z.string().min(2).optional(), teamId: z.string().optional(), wabaId: z.string().nullable().optional(), verifyToken: z.string().nullable().optional(), accessToken: z.string().min(5).optional(), status: z.literal('DISABLED').optional() }) }), h(async (req, res) => {
  const id = String(req.params.id);
  const before = await prisma.channelAccount.findUnique({ where: { id } });
  if (!before) throw NotFound();
  const { accessToken, ...rest } = req.body;
  const integrationChanged = !!(accessToken || rest.externalId || rest.wabaId !== undefined || rest.verifyToken !== undefined);
  const row = await prisma.channelAccount.update({ where: { id }, data: { ...rest, ...(integrationChanged ? { webhookSubscriptionConfirmedAt: null } : {}), ...(accessToken ? { accessTokenEncrypted: encrypt(accessToken), status: 'NEEDS_ATTENTION', lastError: null } : {}) }, include: { team: true } });
  await audit({ actorId: actorOf(req).id, action: 'channel.update', entityType: 'ChannelAccount', entityId: id, before: dto(before), after: dto(row), req });
  ok(res, dto(row));
}));
function safeMetaFailure(error: unknown) {
  const code = error instanceof AppError ? error.code : 'META_REQUEST_FAILED';
  return { ok: false, code, message: error instanceof AppError && error.status === 401 ? 'Meta rejected the access token' : 'Meta API verification failed' };
}
async function getChannelHealth(c: any) {
  const webhook = { urlConfigured: !!config.META_WEBHOOK_URL, https: config.META_WEBHOOK_URL.startsWith('https://'), verifyTokenConfigured: webhookVerifyTokenConfigured(c.channel, c.verifyToken, config.META_VERIFY_TOKEN, config.WHATSAPP_VERIFY_TOKEN), appSecretConfigured: !!config.META_APP_SECRET };
  if (config.META_MODE !== 'live') return { mode: config.META_MODE, ready: false, message: 'Mock mode is not connected to Meta; no connection was attempted.', webhook, asset: { ok: false, message: 'Not checked in mock mode' }, subscription: { ok: false, message: 'Not checked in mock mode' }, appWebhook: { ok: false, message: 'Not checked in mock mode' } };
  if (!c.accessTokenEncrypted) return { mode: 'live', ready: false, message: 'Add a Meta access token before checking this channel.', webhook, asset: { ok: false, message: 'Access token missing' }, subscription: { ok: false, message: 'Not checked' }, appWebhook: { ok: false, message: 'Not checked' } };
  const token = (await import('../../common/crypto.js')).decrypt(c.accessTokenEncrypted);
  let asset: any = { ok: false, message: 'Not checked' };
  let subscription: any = { ok: false, message: 'Not checked' };
  let appWebhook: any = { ok: false, message: 'Not checked' };
  try {
    if (c.channel === 'WHATSAPP') {
      const phone: any = await (await graph(`/${encodeURIComponent(c.externalId)}?fields=id,display_phone_number,verified_name`, token)).json();
      const wabaId = c.wabaId;
      if (!wabaId) {
        asset = { ok: false, message: 'WhatsApp phone number is accessible, but its WABA ID is not configured.', phoneNumberId: phone.id };
      } else {
        const numbers: any = await (await graph(`/${encodeURIComponent(wabaId)}/phone_numbers?fields=id`, token)).json();
        const linked = (numbers.data ?? []).some((n: any) => n.id === phone.id);
        asset = { ok: linked, phoneNumberId: phone.id, phoneNumber: phone.display_phone_number, verifiedName: phone.verified_name, wabaId, message: linked ? 'Phone number is accessible and linked to this WABA.' : 'Phone number is not listed under the configured WABA.' };
        const apps: any = await (await graph(`/${encodeURIComponent(wabaId)}/subscribed_apps`, token)).json();
        const matchingApp = config.META_APP_ID ? (apps.data ?? []).some((x: any) => x.id === config.META_APP_ID) : null;
        subscription = { ok: matchingApp === true, appSubscriptionVerified: matchingApp !== null, message: matchingApp === null ? 'Set META_APP_ID to verify the subscribed app.' : matchingApp ? 'This Meta app is subscribed to the WABA.' : 'This Meta app is not subscribed to the WABA.' };
      }
      // Meta requires WhatsApp webhook fields to be checked in the App Dashboard.
      appWebhook = { ok: !!c.webhookSubscriptionConfirmedAt, manualCheckRequired: !c.webhookSubscriptionConfirmedAt, manuallyConfirmedAt: c.webhookSubscriptionConfirmedAt, message: c.webhookSubscriptionConfirmedAt ? 'WhatsApp messages subscription was manually confirmed in the Meta App Dashboard.' : 'Verify whatsapp_business_account > messages in the Meta App Dashboard; this subscription is not exposed by the WhatsApp webhook API.' };
    } else {
      const page: any = await (await graph(`/${encodeURIComponent(c.externalId)}?fields=id,name`, token)).json();
      asset = { ok: page.id === c.externalId, pageId: page.id, pageName: page.name, message: page.id === c.externalId ? 'Facebook Page is accessible.' : 'Returned Page ID does not match.' };
      const apps: any = await (await graph(`/${encodeURIComponent(c.externalId)}/subscribed_apps?fields=id,name,subscribed_fields`, token)).json();
      const app = config.META_APP_ID ? (apps.data ?? []).find((x: any) => x.id === config.META_APP_ID) : null;
      const subscribed = config.META_APP_ID ? !!app?.subscribed_fields?.includes('messages') : null;
      subscription = { ok: subscribed === true, appSubscriptionVerified: subscribed !== null, messagesSubscribed: subscribed === true, message: subscribed === null ? 'Set META_APP_ID to verify the subscribed app.' : subscribed ? 'This Meta app is subscribed to Page messages.' : app ? 'The app is connected to the Page, but messages is not subscribed.' : 'This Meta app is not subscribed to the Page.' };
      if (config.META_APP_ID && config.META_APP_SECRET) {
        const appToken = `${config.META_APP_ID}|${config.META_APP_SECRET}`;
        const subs: any = await (await graph(`/${encodeURIComponent(config.META_APP_ID)}/subscriptions`, appToken)).json();
        const pageSub = (subs.data ?? []).find((x: any) => x.object === 'page');
        const fields = Array.isArray(pageSub?.fields) ? pageSub.fields.map((x: any) => typeof x === 'string' ? x : x.name) : [];
        const callbackMatches = !!config.META_WEBHOOK_URL && pageSub?.callback_url === config.META_WEBHOOK_URL;
        appWebhook = { ok: !!pageSub?.active && fields.includes('messages') && callbackMatches, active: !!pageSub?.active, messagesSubscribed: fields.includes('messages'), callbackMatches, message: 'Checks the Page messages field and callback URL in app-wide webhook subscriptions.' };
      } else appWebhook = { ok: false, message: 'META_APP_ID and META_APP_SECRET are required to verify app-wide Page webhooks.' };
    }
  } catch (e) {
    const failure = safeMetaFailure(e);
    if (!asset.ok) asset = failure; else if (!subscription.ok) subscription = failure; else appWebhook = failure;
  }
  const ready = asset.ok && subscription.ok && webhook.urlConfigured && webhook.https && webhook.verifyTokenConfigured && webhook.appSecretConfigured && appWebhook.ok;
  const readyMessage = c.channel === 'WHATSAPP' ? 'WhatsApp assets and credentials passed checks; the messages subscription was manually confirmed.' : 'Messenger assets, Page subscription, and app webhook passed checks.';
  return { mode: 'live', ready, message: ready ? readyMessage : 'At least one Meta asset, permission, subscription, or webhook check is incomplete.', webhook, asset, subscription, appWebhook };
}
channelsRouter.get('/:id/health', h(async (req, res) => {
  const c = await prisma.channelAccount.findUnique({ where: { id: String(req.params.id) } });
  if (!c) throw NotFound();
  ok(res, await getChannelHealth(c));
}));
channelsRouter.post('/:id/test', h(async (req, res) => {
  const c = await prisma.channelAccount.findUnique({ where: { id: String(req.params.id) } });
  if (!c) throw NotFound();
  const health = await getChannelHealth(c);
  ok(res, { ok: health.ready, ...health });
}));
channelsRouter.post('/:id/activate', validate({ body: z.object({ confirmedWebhookSubscription: z.boolean().default(false) }) }), h(async (req, res) => {
  const c = await prisma.channelAccount.findUnique({ where: { id: String(req.params.id) } });
  if (!c) throw NotFound();
  const health: any = await getChannelHealth(c);
  const automatedChecks = health.mode === 'live' && health.asset?.ok && health.subscription?.ok && health.webhook?.urlConfigured && health.webhook?.https && health.webhook?.verifyTokenConfigured && health.webhook?.appSecretConfigured;
  const webhookVerified = c.channel === 'MESSENGER' ? health.appWebhook?.ok : req.body.confirmedWebhookSubscription;
  if (!automatedChecks || !webhookVerified) throw BadRequest('Channel checks are incomplete. Verify the Meta asset, subscriptions, and webhook configuration first.');
  const before = c.status;
  const row = await prisma.channelAccount.update({ where: { id: c.id }, data: { status: 'ACTIVE', lastError: null, ...(c.channel === 'WHATSAPP' ? { webhookSubscriptionConfirmedAt: new Date() } : {}) }, include: { team: true } });
  await audit({ actorId: actorOf(req).id, action: 'channel.activated', entityType: 'ChannelAccount', entityId: c.id, before: { status: before }, after: { status: row.status, manuallyConfirmedWebhook: c.channel === 'WHATSAPP' }, req });
  ok(res, dto(row));
}));
channelsRouter.post('/:id/subscribe', h(async (req, res) => {
  const c = await prisma.channelAccount.findUnique({ where: { id: String(req.params.id) } });
  if (!c) throw NotFound();
  if (config.META_MODE !== 'live') throw BadRequest('Meta subscriptions cannot be changed while META_MODE is mock');
  if (c.channel !== 'MESSENGER') throw BadRequest('WhatsApp subscriptions must be configured in the Meta App Dashboard');
  if (!c.accessTokenEncrypted) throw BadRequest('Add a Page access token first');
  const token = (await import('../../common/crypto.js')).decrypt(c.accessTokenEncrypted);
  await graph(`/${encodeURIComponent(c.externalId)}/subscribed_apps`, token, { method: 'POST', json: { subscribed_fields: ['messages'] } });
  await audit({ actorId: actorOf(req).id, action: 'channel.messenger_subscribed', entityType: 'ChannelAccount', entityId: c.id, after: { subscribedFields: ['messages'] }, req });
  ok(res, await getChannelHealth(c));
}));
// failed webhook events (dead letters) + manual retry
channelsRouter.get('/webhook-events/failed', h(async (_req, res) => ok(res, await prisma.webhookEvent.findMany({ where: { status: 'FAILED' }, orderBy: { receivedAt: 'desc' }, take: 100, select: { id: true, provider: true, error: true, attempts: true, receivedAt: true } }))));
channelsRouter.post('/webhook-events/:id/retry', h(async (req, res) => {
  const ev = await prisma.webhookEvent.findUnique({ where: { id: String(req.params.id) } });
  if (!ev) throw NotFound();
  await prisma.webhookEvent.update({ where: { id: ev.id }, data: { status: 'RECEIVED', processingAt: null } });
  scheduleWebhook(ev.id);
  noContent(res);
}));
