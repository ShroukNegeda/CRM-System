import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({
  rows: new Map<string, any>(),
  create: vi.fn(),
  findUnique: vi.fn(),
  emit: vi.fn(),
}));

vi.mock('../src/common/prisma.js', () => ({ prisma: { notification: { create: fakes.create, findUnique: fakes.findUnique } } }));
vi.mock('../src/common/events.js', () => ({ bus: { emit: fakes.emit } }));
vi.mock('../src/middleware/http.js', () => {
  const pass = (_req: any, _res: any, next: any) => next();
  return { authenticate: pass, actorOf: vi.fn(), h: () => pass, q: vi.fn(), validate: () => pass };
});
vi.mock('../src/common/response.js', () => ({ ok: vi.fn(), noContent: vi.fn() }));
vi.mock('../src/middleware/pagination.js', () => ({ pageQuery: { extend: vi.fn(() => ({})) }, paginateArgs: vi.fn(), pageResult: vi.fn() }));

import { notifyOnce } from '../src/modules/notifications/notifications.js';

beforeEach(() => {
  fakes.rows.clear();
  fakes.create.mockReset().mockImplementation(async ({ data }) => {
    if (fakes.rows.has(data.id)) throw Object.assign(new Error('unique'), { code: 'P2002' });
    fakes.rows.set(data.id, data);
    return data;
  });
  fakes.findUnique.mockReset().mockImplementation(async ({ where }) => fakes.rows.get(where.id) ?? null);
  fakes.emit.mockReset();
});

describe('retry-safe inbound notification', () => {
  it('creates and emits one notification for a repeated message key', async () => {
    const notification = { type: 'conversation.new_message', title: 'New message', entityType: 'Conversation', entityId: 'conversation-1' };
    const first = await notifyOnce('user-1', notification, 'inbound:channel-1:wamid.1');
    const retry = await notifyOnce('user-1', notification, 'inbound:channel-1:wamid.1');

    expect(first.id).toBe(retry.id);
    expect(fakes.rows.size).toBe(1);
    expect(fakes.emit).toHaveBeenCalledOnce();
  });
});
