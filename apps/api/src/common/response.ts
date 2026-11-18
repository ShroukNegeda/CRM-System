import type { Response } from 'express';

export interface Meta { nextCursor?: string | null; total?: number; [k: string]: unknown }
export const ok = <T>(res: Response, data: T, meta?: Meta, status = 200) =>
  res.status(status).json({ success: true, data, ...(meta ? { meta } : {}) });
export const created = <T>(res: Response, data: T) => ok(res, data, undefined, 201);
export const noContent = (res: Response) => res.status(204).end();
