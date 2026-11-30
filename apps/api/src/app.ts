import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { pinoHttp } from 'pino-http';
import { randomUUID } from 'node:crypto';
import { config } from './common/config.js';
import { logger } from './common/logger.js';
import { prisma } from './common/prisma.js';
import { errorHandler, notFoundHandler } from './middleware/http.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { temporaryAuthDiagnosticRouter } from './modules/auth/temporary-auth-diagnostic.routes.js';
import { channelsRouter, webhookRouter, whatsappWebhookRouter } from './modules/channels/channels.routes.js';
import { inboxRouter } from './modules/inbox/inbox.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.js';
import { orgRouter } from './modules/org/org.routes.js';
import { rbacRouter } from './modules/rbac/rbac.routes.js';
import { reassignmentRouter } from './modules/sales/reassignment.routes.js';
import { salesRouter } from './modules/sales/sales.routes.js';
import { paymentsRouter } from './modules/payments/payments.routes.js';
import { systemRouter } from './modules/system/system.routes.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(pinoHttp({ logger, genReqId: (req) => (req.headers['x-request-id'] as string) ?? randomUUID(), autoLogging: !config.isTest }));
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins, credentials: true }));
  app.use(compression());
  app.use(cookieParser());
  // keep the RAW body: Meta signatures are verified against it
  app.use(express.json({ limit: '1mb', verify: (req: any, _res, buf) => { req.rawBody = buf; } }));

  app.get('/health', (_req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));
  app.get('/health/db', async (_req, res) => { try { await prisma.$queryRaw`SELECT 1`; res.json({ status: 'ok' }); } catch { res.status(503).json({ status: 'down' }); } });

  app.get('/health/redis', (_req, res) => res.json({ status: 'not_configured', note: 'In-process queue is used; configure REDIS_URL + BullMQ for multi-instance production.' }));
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false, skip: () => !config.RATE_LIMIT_ENABLED || config.isTest, message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests' } } }));
  app.use('/webhooks', webhookRouter);
  app.use('/api/webhooks', whatsappWebhookRouter);
  app.use('/api/_temporary', temporaryAuthDiagnosticRouter);
  app.use('/api/auth', authRouter);
  app.use('/api', systemRouter);
  app.use('/api', orgRouter);
  app.use('/api/rbac', rbacRouter);
  app.use('/api/channels', channelsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/reassignment', reassignmentRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api', inboxRouter);
  app.use('/api', salesRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
