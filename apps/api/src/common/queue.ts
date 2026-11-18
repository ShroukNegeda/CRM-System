import { logger } from './logger.js';

/**
 * Minimal in-process job queue with retry/backoff (dev + tests, no Redis needed).
 * In production the same `enqueue(name, payload)` API can be backed by BullMQ+Redis:
 * register handlers with `registerJob` and swap the transport here.
 */
type Handler<T = any> = (payload: T) => Promise<void>;
const handlers = new Map<string, Handler>();
let pending = 0;
const idleWaiters: Array<() => void> = [];
export const deadLetter: Array<{ name: string; payload: unknown; error: string }> = [];

export const registerJob = <T>(name: string, h: Handler<T>) => handlers.set(name, h as Handler);

export function enqueue<T>(name: string, payload: T, opts: { attempts?: number; backoffMs?: number } = {}) {
  const attempts = opts.attempts ?? 3, backoff = opts.backoffMs ?? 500;
  pending++;
  const run = async (n: number): Promise<void> => {
    try {
      const h = handlers.get(name);
      if (!h) throw new Error(`No handler for job ${name}`);
      await h(payload);
      done();
    } catch (err: any) {
      if (n < attempts) setTimeout(() => void run(n + 1), backoff * 2 ** (n - 1));
      else { deadLetter.push({ name, payload, error: String(err?.message ?? err) }); logger.error({ err, name }, 'job failed permanently'); done(); }
    }
  };
  setImmediate(() => void run(1));
}
function done() { pending--; if (pending === 0) idleWaiters.splice(0).forEach((f) => f()); }
/** Await all queued jobs (used by tests). */
export const drainQueue = () => (pending === 0 ? Promise.resolve() : new Promise<void>((r) => idleWaiters.push(r)));
