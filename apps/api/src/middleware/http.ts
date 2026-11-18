import type { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt from 'jsonwebtoken';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { config } from '../common/config.js';
import { AppError, BadRequest, Forbidden, Unauthorized } from '../common/errors.js';
import { logger } from '../common/logger.js';
import { assertCan, loadActor, type Actor } from '../modules/rbac/policy.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { actor?: Actor; rawBody?: Buffer } }
}

export const h = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { fn(req, res, next).catch(next); };

export const authenticate: RequestHandler = h(async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw Unauthorized('Missing token');
  let payload: any;
  try { payload = jwt.verify(header.slice(7), config.JWT_ACCESS_SECRET, { audience: 'access' }); }
  catch { throw Unauthorized('Invalid or expired token'); }
  // Loaded fresh each request: a disabled user or revoked permission is effective immediately.
  const actor = await loadActor(payload.sub);
  if (!actor) throw Unauthorized('Account disabled or not found');
  req.actor = actor;
  next();
});

export const actorOf = (req: Request): Actor => {
  if (!req.actor) throw Unauthorized();
  return req.actor;
};
export const requirePermission = (...keys: string[]): RequestHandler => (req, _res, next) => {
  try { const a = actorOf(req); if (!keys.some((k) => a.permissions.has(k))) throw Forbidden(`Missing permission: ${keys.join(' | ')}`); next(); }
  catch (e) { next(e); }
};
export { assertCan };

export function validate<B extends ZodTypeAny = ZodTypeAny, Q extends ZodTypeAny = ZodTypeAny, P extends ZodTypeAny = ZodTypeAny>(
  schemas: { body?: B; query?: Q; params?: P },
): RequestHandler {
  return (req, _res, next) => {
    try {
      if (schemas.body) req.body = schemas.body.parse(req.body);
      if (schemas.query) (req as any).validatedQuery = schemas.query.parse(req.query);
      if (schemas.params) req.params = schemas.params.parse(req.params) as any;
      next();
    } catch (e) { next(e); }
  };
}
export const q = <T = any>(req: Request): T => ((req as any).validatedQuery ?? req.query) as T;

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction) {
  next(new AppError(404, 'NOT_FOUND', 'Route not found'));
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid request', details: err.flatten() } });
  }
  if (err instanceof AppError) {
    return res.status(err.status).json({ success: false, error: { code: err.code, message: err.message, details: err.details } });
  }
  if (err?.code === 'P2002') return res.status(409).json({ success: false, error: { code: 'CONFLICT', message: 'Duplicate value', details: err.meta } });
  if (err?.code === 'P2025') return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ success: false, error: { code: 'BAD_JSON', message: 'Malformed JSON' } });
  if (err?.name === 'MulterError') return res.status(400).json({ success: false, error: { code: 'UPLOAD_ERROR', message: err.message } });
  logger.error({ err, path: req.path }, 'unhandled error');
  res.status(500).json({ success: false, error: { code: 'INTERNAL', message: config.isProd ? 'Internal server error' : String(err?.message ?? err) } });
}
export const bad = BadRequest;
