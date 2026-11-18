import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../common/audit.js';
import { NotFound } from '../../common/errors.js';
import { prisma } from '../../common/prisma.js';
import { ok } from '../../common/response.js';
import { getSetting, setSetting, SETTING_DEFAULTS } from '../../common/settings.js';
import { readFile, verifyDownload } from '../../common/storage.js';
import { actorOf, authenticate, h, q, requirePermission, validate } from '../../middleware/http.js';
import { pageQuery, paginateArgs, pageResult } from '../../middleware/pagination.js';

export const systemRouter = Router();

// Signed, short-lived download links (issued only after a permission check). No auth header so <img>/<a> work.
systemRouter.get('/media/:token', h(async (req, res) => {
  let tok: { key: string; mime?: string };
  try { tok = verifyDownload(String(req.params.token)); } catch { throw NotFound(); }
  const buf = await readFile(tok.key).catch(() => { throw NotFound(); });
  res.setHeader('Content-Type', tok.mime ?? 'application/octet-stream');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buf);
}));

systemRouter.get('/settings/public', authenticate, h(async (_req, res) => ok(res, { idle_after_minutes: await getSetting('idle_after_minutes'), default_currency: await getSetting('default_currency'), whatsapp_window_hours: await getSetting('whatsapp_window_hours') })));
systemRouter.get('/settings', authenticate, requirePermission('settings.manage'), h(async (_req, res) => {
  const rows = await prisma.systemSetting.findMany();
  const merged = Object.entries(SETTING_DEFAULTS).map(([key, d]) => ({ key, description: d.description, value: rows.find((r) => r.key === key)?.value ?? d.value }));
  ok(res, merged);
}));
systemRouter.put('/settings/:key', authenticate, requirePermission('settings.manage'), validate({ body: z.object({ value: z.any() }) }), h(async (req, res) => {
  const key = String(req.params.key);
  if (!(key in SETTING_DEFAULTS)) throw NotFound('Unknown setting');
  const before = await getSetting(key);
  await setSetting(key, req.body.value);
  await audit({ actorId: actorOf(req).id, action: 'settings.update', entityType: 'SystemSetting', entityId: key, before, after: req.body.value, req });
  ok(res, { key, value: req.body.value });
}));
systemRouter.get('/audit', authenticate, requirePermission('audit.read'), validate({ query: pageQuery.extend({ action: z.string().optional(), entityType: z.string().optional(), entityId: z.string().optional(), actorId: z.string().optional() }) }), h(async (req, res) => {
  const f = q(req);
  const rows = await prisma.auditLog.findMany({ where: { ...(f.action ? { action: { startsWith: f.action } } : {}), ...(f.entityType ? { entityType: f.entityType } : {}), ...(f.entityId ? { entityId: f.entityId } : {}), ...(f.actorId ? { actorId: f.actorId } : {}) }, orderBy: { at: 'desc' }, ...paginateArgs(f.cursor, f.limit) });
  const { items, nextCursor } = pageResult(rows, f.limit);
  ok(res, items, { nextCursor });
}));
