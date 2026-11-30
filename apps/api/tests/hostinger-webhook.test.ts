import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  config: {
    SOCKET_IO_ENABLED: false,
    WEBHOOK_PROCESSING_MODE: 'inline',
    META_APP_SECRET: 'unit-test-app-secret',
    META_VERIFY_TOKEN: '',
    WHATSAPP_VERIFY_TOKEN: 'unit-test-verify-token',
    META_WEBHOOK_URL: '',
    META_APP_ID: '',
    META_GRAPH_VERSION: 'v27.0',
    META_MODE: 'live',
    NODE_ENV: 'test',
    ENCRYPTION_KEY: 'c'.repeat(64),
  } as Record<string, any>,
  events: new Map<string, any>(),
  prisma: { webhookEvent: {
    create: vi.fn(), findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn(),
  } },
  enqueue: vi.fn(),
  registerJob: vi.fn(),
  ingestMessage: vi.fn(),
  applyStatus: vi.fn(),
}));

vi.mock('../src/common/config.js', () => ({ config: mocks.config }));
vi.mock('../src/common/prisma.js', () => ({ prisma: mocks.prisma }));
vi.mock('../src/common/queue.js', () => ({ enqueue: mocks.enqueue, registerJob: mocks.registerJob }));
vi.mock('../src/common/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/modules/channels/conversation.service.js', () => ({ ingestMessage: mocks.ingestMessage, applyStatus: mocks.applyStatus }));
vi.mock('../src/middleware/http.js', () => ({
  h: (fn: any) => (req: any, res: any, next: any) => Promise.resolve(fn(req, res, next)).catch(next),
  authenticate: (_req: any, _res: any, next: any) => next(),
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
  actorOf: vi.fn(), validate: () => (_req: any, _res: any, next: any) => next(),
}));

import { whatsappWebhookRouter } from '../src/modules/channels/channels.routes.js';

function makeApp() {
  const app = express();
  app.use(express.json({ verify: (req: any, _res, body) => { req.rawBody = body; } }));
  app.use('/api/webhooks', whatsappWebhookRouter);
  app.use((error: any, _req: any, res: any, _next: any) => res.status(error.status ?? 500).json({ error: error.code ?? 'INTERNAL' }));
  return app;
}

function payload(messageId = 'wamid.test-1') {
  return {
    object: 'whatsapp_business_account',
    entry: [{ id: 'test-waba', changes: [{ field: 'messages', value: {
      messaging_product: 'whatsapp', metadata: { phone_number_id: 'test-phone-id' },
      contacts: [{ profile: { name: 'Test contact' }, wa_id: '201000000000' }],
      messages: [{ from: '201000000000', id: messageId, timestamp: '1700000000', type: 'text', text: { body: 'Test message' } }],
    } }] }],
  };
}

function signedPost(app: express.Express, data: unknown) {
  const raw = JSON.stringify(data);
  const signature = `sha256=${crypto.createHmac('sha256', mocks.config.META_APP_SECRET).update(raw).digest('hex')}`;
  return request(app).post('/api/webhooks/meta/whatsapp').set('content-type', 'application/json').set('x-hub-signature-256', signature).send(raw);
}

beforeEach(() => {
  mocks.events.clear();
  mocks.config.WEBHOOK_PROCESSING_MODE = 'inline';
  mocks.config.SOCKET_IO_ENABLED = false;
  mocks.ingestMessage.mockReset().mockResolvedValue(undefined);
  mocks.applyStatus.mockReset().mockResolvedValue(undefined);
  mocks.enqueue.mockReset();
  mocks.registerJob.mockReset();
  mocks.prisma.webhookEvent.create.mockReset().mockImplementation(async ({ data }) => {
    if ([...mocks.events.values()].some((event) => event.eventKey === data.eventKey)) throw Object.assign(new Error('unique'), { code: 'P2002' });
    const event = { id: `event-${mocks.events.size + 1}`, ...data, status: 'RECEIVED', attempts: 0, processingAt: null };
    mocks.events.set(event.id, event);
    return event;
  });
  mocks.prisma.webhookEvent.findUnique.mockReset().mockImplementation(async ({ where }) =>
    where.eventKey ? [...mocks.events.values()].find((event) => event.eventKey === where.eventKey) ?? null : mocks.events.get(where.id) ?? null);
  mocks.prisma.webhookEvent.findUniqueOrThrow.mockReset().mockImplementation(async ({ where }) => {
    const event = mocks.events.get(where.id);
    if (!event) throw new Error('missing event');
    return event;
  });
  mocks.prisma.webhookEvent.updateMany.mockReset().mockImplementation(async ({ where, data }) => {
    const event = mocks.events.get(where.id);
    if (!event) return { count: 0 };
    const reclaimable = event.status === 'RECEIVED' || event.status === 'FAILED' ||
      (where.OR && event.status === 'PROCESSING' && event.processingAt < where.OR[1].processingAt.lt);
    if (!reclaimable) return { count: 0 };
    Object.assign(event, data, { attempts: event.attempts + data.attempts.increment });
    return { count: 1 };
  });
  mocks.prisma.webhookEvent.update.mockReset().mockImplementation(async ({ where, data }) => {
    const event = mocks.events.get(where.id);
    Object.assign(event, data);
    return event;
  });
});

describe('Hostinger inline WhatsApp webhook mode', () => {
  it('verifies the public GET handshake and rejects a wrong token', async () => {
    const app = makeApp();
    const good = await request(app).get('/api/webhooks/meta/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'unit-test-verify-token', 'hub.challenge': 'challenge' });
    const bad = await request(app).get('/api/webhooks/meta/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': 'challenge' });
    expect(good.status).toBe(200);
    expect(good.text).toBe('challenge');
    expect(bad.status).toBe(403);
  });

  it('rejects an invalid signature before persisting anything', async () => {
    const app = makeApp();
    const response = await request(app).post('/api/webhooks/meta/whatsapp').send(payload()).set('x-hub-signature-256', 'sha256=invalid');
    expect(response.status).toBe(401);
    expect(mocks.prisma.webhookEvent.create).not.toHaveBeenCalled();
  });

  it('rejects an unexpected webhook object without acknowledging it', async () => {
    const response = await signedPost(makeApp(), { object: 'page', entry: [] });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe('BAD_REQUEST');
    expect(mocks.prisma.webhookEvent.create).not.toHaveBeenCalled();
  });

  it('persists and processes a valid signed event before acknowledging it', async () => {
    const response = await signedPost(makeApp(), payload());
    expect(response.status).toBe(200);
    expect(response.body.data.accepted).toBe(true);
    expect(mocks.ingestMessage).toHaveBeenCalledOnce();
    expect([...mocks.events.values()][0].status).toBe('PROCESSED');
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('processes message delivery status updates before acknowledging them', async () => {
    const statusPayload = {
      object: 'whatsapp_business_account',
      entry: [{ changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: 'test-phone-id' },
        statuses: [{ id: 'wamid.outbound-test', status: 'read', timestamp: '1700000001' }],
      } }] }],
    };
    const response = await signedPost(makeApp(), statusPayload);

    expect(response.status).toBe(200);
    expect(mocks.applyStatus).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'status', channel: 'WHATSAPP', accountExternalId: 'test-phone-id',
      messageId: 'wamid.outbound-test', status: 'READ',
    }));
    expect([...mocks.events.values()][0].status).toBe('PROCESSED');
  });

  it('acknowledges a repeated processed payload without processing it twice', async () => {
    const app = makeApp();
    await signedPost(app, payload());
    const repeated = await signedPost(app, payload());
    expect(repeated.status).toBe(200);
    expect(repeated.body.data.duplicate).toBe(true);
    expect(mocks.ingestMessage).toHaveBeenCalledOnce();
  });

  it('does not acknowledge a duplicate delivery while the durable event is still processing', async () => {
    const app = makeApp();
    await signedPost(app, payload());
    const event = [...mocks.events.values()][0];
    event.status = 'PROCESSING';
    event.processingAt = new Date();

    const repeated = await signedPost(app, payload());

    expect(repeated.status).toBe(503);
    expect(repeated.body.error).toBe('WEBHOOK_PROCESSING');
    expect(mocks.ingestMessage).toHaveBeenCalledOnce();
  });

  it('marks processing failures and returns an error instead of a false success', async () => {
    const app = makeApp();
    mocks.ingestMessage.mockRejectedValueOnce(new Error('simulated processing failure'));
    const failed = await signedPost(app, payload());
    expect(failed.status).toBe(500);
    expect([...mocks.events.values()][0].status).toBe('FAILED');

    const retried = await signedPost(app, payload());
    expect(retried.status).toBe(200);
    expect([...mocks.events.values()][0].status).toBe('PROCESSED');
    expect(mocks.ingestMessage).toHaveBeenCalledTimes(2);
  });

  it('returns an error if the durable event insert fails', async () => {
    mocks.prisma.webhookEvent.create.mockRejectedValueOnce(new Error('simulated database outage'));
    const response = await signedPost(makeApp(), payload());
    expect(response.status).toBe(500);
    expect(response.body.data?.accepted).not.toBe(true);
  });
});
