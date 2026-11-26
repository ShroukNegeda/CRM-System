import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({
  parsedUploads: 0,
  conversationFindFirst: vi.fn(),
  actor: { id: 'upload-test-user', permissions: new Set<string>() },
}));

vi.mock('multer', () => {
  const multer = () => ({
    single: () => (_req: unknown, _res: unknown, next: () => void) => {
      fakes.parsedUploads++;
      next();
    },
  });
  (multer as any).memoryStorage = () => ({});
  return { default: multer };
});
vi.mock('../src/common/prisma.js', () => ({ prisma: { conversation: { findFirst: fakes.conversationFindFirst } } }));
vi.mock('../src/modules/rbac/policy.js', () => ({
  can: (actor: typeof fakes.actor, permission: string) => actor.permissions.has(permission),
  canViewFullPhone: () => false,
  assertCan: vi.fn(),
  loadActor: vi.fn(),
  fileScopeWhere: () => ({}),
  scopeWhere: () => ({}),
}));
vi.mock('../src/middleware/http.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/middleware/http.js')>();
  return {
    ...actual,
    authenticate: (req: any, _res: any, next: () => void) => { req.actor = fakes.actor; next(); },
  };
});
vi.mock('../src/modules/channels/conversation.service.js', () => ({
  recordAssignment: vi.fn(), sendOutbound: vi.fn(), windowOpen: vi.fn(),
}));

const { inboxRouter } = await import('../src/modules/inbox/inbox.routes.js');
const { salesRouter } = await import('../src/modules/sales/sales.routes.js');

const app = express();
app.use('/inbox', inboxRouter);
app.use('/sales', salesRouter);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err.status ?? 500).json({ error: err.message }));

describe('upload authorization precedes in-memory multipart parsing', () => {
  beforeEach(() => {
    fakes.parsedUploads = 0;
    fakes.actor.permissions.clear();
    fakes.conversationFindFirst.mockReset().mockResolvedValue({ id: 'conversation-1', assigneeId: null });
  });

  it('rejects an unauthorized Inbox media reply before Multer reads the file', async () => {
    const response = await request(app).post('/inbox/conversations/conversation-1/messages/media')
      .attach('file', Buffer.from('test'), { filename: 'test.txt', contentType: 'text/plain' });

    expect(response.status).toBe(403);
    expect(fakes.parsedUploads).toBe(0);
  });

  it('rejects an unauthorized customer-file document upload before Multer reads the file', async () => {
    const response = await request(app).post('/sales/files/file-1/documents')
      .attach('file', Buffer.from('test'), { filename: 'test.pdf', contentType: 'application/pdf' });

    expect(response.status).toBe(403);
    expect(fakes.parsedUploads).toBe(0);
    expect(fakes.conversationFindFirst).not.toHaveBeenCalled();
  });
});
