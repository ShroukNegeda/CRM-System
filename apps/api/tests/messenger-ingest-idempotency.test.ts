import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({
  conversations: [] as any[],
  messages: [] as any[],
  failConversationUpdate: false,
  failAfterCommit: false,
  account: { id: 'messenger-account', channel: 'MESSENGER', externalId: 'page-test', teamId: 'team-test', status: 'ACTIVE', accessTokenEncrypted: null, wabaId: null },
  prisma: {
    channelAccount: { findUnique: vi.fn() },
    conversation: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(), update: vi.fn() },
    customer: { findFirst: vi.fn() },
    lead: { upsert: vi.fn() },
    message: { create: vi.fn(), findUnique: vi.fn() },
    messageAttachment: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
  emit: vi.fn(),
  notifyOnce: vi.fn(),
}));

vi.mock('../src/common/prisma.js', () => ({ prisma: fakes.prisma, Prisma: {} }));
vi.mock('../src/common/events.js', () => ({ bus: { on: vi.fn(), emit: fakes.emit } }));
vi.mock('../src/common/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/common/storage.js', () => ({ putFile: vi.fn() }));
vi.mock('../src/common/phone.js', () => ({ encryptPhone: vi.fn(), phoneHash: vi.fn() }));
vi.mock('../src/common/settings.js', () => ({ getSetting: vi.fn().mockResolvedValue(24) }));
vi.mock('../src/modules/notifications/notifications.js', () => ({ notify: vi.fn(), notifyOnce: fakes.notifyOnce }));
vi.mock('../src/modules/channels/providers.js', () => ({
  credsOf: vi.fn(() => ({ externalId: 'page-test', accessToken: 'test-fixture-token', wabaId: null })),
  providerFor: vi.fn(() => ({ getProfileName: vi.fn(), downloadMedia: vi.fn() })),
}));

import { ingestMessage } from '../src/modules/channels/conversation.service.js';

const event = {
  kind: 'message' as const,
  channel: 'MESSENGER' as const,
  accountExternalId: 'page-test',
  contactId: 'psid-test',
  contactName: 'Messenger test contact',
  messageId: 'mid.messenger-idempotency-test',
  type: 'TEXT' as const,
  body: 'Messenger test message',
  timestamp: new Date('2026-11-01T10:00:00Z'),
};

function uniqueError() { return Object.assign(new Error('unique'), { code: 'P2002' }); }

beforeEach(() => {
  fakes.conversations.splice(0);
  fakes.messages.splice(0);
  fakes.failConversationUpdate = false;
  fakes.failAfterCommit = false;
  fakes.emit.mockReset();
  fakes.notifyOnce.mockReset().mockResolvedValue({ id: 'notification-test' });

  fakes.prisma.channelAccount.findUnique.mockReset().mockResolvedValue(fakes.account);
  fakes.prisma.customer.findFirst.mockReset().mockResolvedValue(null);
  fakes.prisma.conversation.findUnique.mockReset().mockImplementation(async () => fakes.conversations[0] ?? null);
  fakes.prisma.conversation.findUniqueOrThrow.mockReset().mockImplementation(async ({ where }: any) => {
    const row = fakes.conversations.find((item) => item.id === where.id);
    if (!row) throw new Error('conversation missing');
    return row;
  });
  fakes.prisma.conversation.create.mockReset().mockImplementation(async ({ data }: any) => {
    const row = { id: 'conversation-test', ...data, leadId: null, assigneeId: 'agent-test', status: 'OPEN', unreadCount: 0, lastInboundAt: null, lastMessageAt: null, team: { strategy: 'MANUAL', maxOpenChats: 10 } };
    fakes.conversations.push(row);
    return row;
  });
  fakes.prisma.conversation.update.mockReset().mockImplementation(async ({ where, data }: any) => {
    const row = fakes.conversations.find((item) => item.id === where.id);
    if (fakes.failConversationUpdate && data.lastInboundAt) throw new Error('simulated conversation update failure');
    if (data.unreadCount?.increment) row.unreadCount += data.unreadCount.increment;
    Object.assign(row, Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'unreadCount')));
    return row;
  });
  fakes.prisma.lead.upsert.mockReset().mockImplementation(async ({ where, create }: any) => ({ id: `lead:${where.conversationId}`, ...create }));
  fakes.prisma.message.create.mockReset().mockImplementation(async ({ data }: any) => {
    if (fakes.messages.some((item) => item.conversationId === data.conversationId && item.externalMessageId === data.externalMessageId)) throw uniqueError();
    const row = { id: `message-${fakes.messages.length + 1}`, ...data };
    fakes.messages.push(row);
    return row;
  });
  fakes.prisma.message.findUnique.mockReset().mockImplementation(async ({ where }: any) =>
    fakes.messages.find((item) => item.conversationId === where.conversationId_externalMessageId.conversationId && item.externalMessageId === where.conversationId_externalMessageId.externalMessageId) ?? null);
  fakes.prisma.messageAttachment.findFirst.mockReset().mockResolvedValue(null);
  fakes.prisma.$transaction.mockReset().mockImplementation(async (callback: any) => {
    const snapshot = structuredClone({ conversations: fakes.conversations, messages: fakes.messages });
    const tx = { message: { create: fakes.prisma.message.create }, conversation: { update: fakes.prisma.conversation.update } };
    try {
      const result = await callback(tx);
      if (fakes.failAfterCommit) {
        fakes.failAfterCommit = false;
        throw new Error('simulated failure after transaction commit');
      }
      return result;
    } catch (error) {
      if ((error as Error).message !== 'simulated failure after transaction commit') {
        fakes.conversations.splice(0, fakes.conversations.length, ...snapshot.conversations);
        fakes.messages.splice(0, fakes.messages.length, ...snapshot.messages);
      }
      throw error;
    }
  });
});

describe('Messenger inbound retry idempotency', () => {
  it('rolls back partial transaction work and completes it on retry', async () => {
    fakes.failConversationUpdate = true;
    await expect(ingestMessage(event)).rejects.toThrow('simulated conversation update failure');
    expect(fakes.messages).toHaveLength(0);
    expect(fakes.conversations[0].unreadCount).toBe(0);

    fakes.failConversationUpdate = false;
    await ingestMessage(event);
    expect(fakes.messages).toHaveLength(1);
    expect(fakes.conversations).toHaveLength(1);
    expect(fakes.conversations[0].unreadCount).toBe(1);
  });

  it('completes post-transaction work on retry without duplicate rows or counters', async () => {
    fakes.failAfterCommit = true;
    await expect(ingestMessage(event)).rejects.toThrow('simulated failure after transaction commit');
    expect(fakes.messages).toHaveLength(1);
    expect(fakes.conversations[0].unreadCount).toBe(1);

    await ingestMessage(event);
    expect(fakes.messages).toHaveLength(1);
    expect(fakes.conversations).toHaveLength(1);
    expect(fakes.conversations[0].unreadCount).toBe(1);
    expect(fakes.emit).toHaveBeenCalledWith('message.created', expect.objectContaining({ messageId: 'message-1' }));
    expect(fakes.notifyOnce).toHaveBeenCalledWith('agent-test', expect.any(Object), 'inbound:messenger-account:mid.messenger-idempotency-test');
  });
});
