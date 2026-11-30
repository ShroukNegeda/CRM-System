import { Router } from 'express';
import { prisma, type DB } from '../../common/prisma.js';
import { bus } from '../../common/events.js';
import { ok, noContent } from '../../common/response.js';
import { actorOf, authenticate, h, q, validate } from '../../middleware/http.js';
import { pageQuery, paginateArgs, pageResult } from '../../middleware/pagination.js';
import { z } from 'zod';
import crypto from 'node:crypto';

export async function notify(
  userId: string,
  n: { type: string; title: string; body?: string; entityType?: string; entityId?: string },
  db: DB = prisma,
) {
  const row = await db.notification.create({ data: { userId, ...n } });
  bus.emit('notification.created', { userId, notificationId: row.id });
  return row;
}

/** Create a notification once for a durable event that may be retried. */
export async function notifyOnce(
  userId: string,
  n: { type: string; title: string; body?: string; entityType?: string; entityId?: string },
  dedupeKey: string,
  db: DB = prisma,
) {
  const id = `dedupe_${crypto.createHash('sha256').update(`${userId}:${dedupeKey}`).digest('hex')}`;
  let row;
  try {
    row = await db.notification.create({ data: { id, userId, ...n } });
  } catch (error: any) {
    if (error?.code !== 'P2002') throw error;
    const existing = await db.notification.findUnique({ where: { id } });
    if (existing) return existing;
    throw error;
  }
  bus.emit('notification.created', { userId, notificationId: row.id });
  return row;
}

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);
notificationsRouter.get('/', validate({ query: pageQuery.extend({ unread: z.coerce.boolean().optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const { cursor, limit, unread } = q(req);
  const rows = await prisma.notification.findMany({
    where: { userId: a.id, ...(unread ? { isRead: false } : {}) }, orderBy: { createdAt: 'desc' }, ...paginateArgs(cursor, limit),
  });
  const { items, nextCursor } = pageResult(rows, limit);
  const unreadCount = await prisma.notification.count({ where: { userId: a.id, isRead: false } });
  ok(res, items, { nextCursor, unreadCount });
}));
notificationsRouter.post('/:id/read', h(async (req, res) => {
  await prisma.notification.updateMany({ where: { id: String(req.params.id), userId: actorOf(req).id }, data: { isRead: true } });
  noContent(res);
}));
notificationsRouter.post('/read-all', h(async (req, res) => {
  await prisma.notification.updateMany({ where: { userId: actorOf(req).id, isRead: false }, data: { isRead: true } });
  noContent(res);
}));
