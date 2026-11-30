import { beforeEach, describe, expect, it, vi } from 'vitest';

const fakes = vi.hoisted(() => ({
  state: { conversations: [] as any[], messages: [] as any[], leads: [] as any[] },
  downloadMedia: vi.fn(),
  putFile: vi.fn(),
  failBeforeInsert: false,
  failAfterInsertBeforeConversationUpdate: false,
  failAfterTransaction: false,
  account: { id: 'channel-1', channel: 'WHATSAPP', externalId: 'phone-id-1', teamId: 'team-1', status: 'ACTIVE', accessTokenEncrypted: null, wabaId: 'waba-1' },
  prisma: {
    channelAccount: { findUnique: vi.fn() },
    conversation: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn(), update: vi.fn() },
    customer: { findFirst: vi.fn() },
    lead: { upsert: vi.fn() },
    message: { create: vi.fn(), findUnique: vi.fn() },
    messageAttachment: { findFirst: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
  },
  emit: vi.fn(),
  notifyOnce: vi.fn(),
}));

vi.mock('../src/common/prisma.js', () => ({ prisma: fakes.prisma, Prisma: {} }));
vi.mock('../src/common/events.js', () => ({ bus: { on: vi.fn(), emit: fakes.emit } }));
vi.mock('../src/common/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/common/storage.js', () => ({ putFile: fakes.putFile }));
vi.mock('../src/common/phone.js', () => ({ encryptPhone: vi.fn(), phoneHash: vi.fn() }));
vi.mock('../src/common/settings.js', () => ({ getSetting: vi.fn().mockResolvedValue(24) }));
vi.mock('../src/modules/notifications/notifications.js', () => ({ notify: vi.fn(), notifyOnce: fakes.notifyOnce }));
vi.mock('../src/modules/channels/providers.js', () => ({
  credsOf: vi.fn(() => ({ externalId: 'phone-id-1', accessToken: 'fake-token', wabaId: 'waba-1' })),
  providerFor: vi.fn(() => ({ downloadMedia: fakes.downloadMedia })),
}));

import { ingestMessage } from '../src/modules/channels/conversation.service.js';

const event = {
  kind: 'message' as const, channel: 'WHATSAPP' as const, accountExternalId: 'phone-id-1', contactId: 'contact-1',
  contactName: 'Test contact', messageId: 'wamid.idempotency-test', type: 'TEXT' as const, body: 'hello', timestamp: new Date('2026-11-01T10:00:00Z'),
};

function uniqueError() { return Object.assign(new Error('unique'), { code: 'P2002' }); }

beforeEach(() => {
  fakes.failBeforeInsert = false;
  fakes.failAfterInsertBeforeConversationUpdate = false;
  fakes.failAfterTransaction = false;
  fakes.downloadMedia.mockReset().mockResolvedValue({ data: Buffer.from('fixture'), mimeType: 'image/png' });
  fakes.putFile.mockReset().mockResolvedValue({ key: 'test/chat/image.png', mimeType: 'image/png', size: 7 });
  fakes.emit.mockReset();
  fakes.notifyOnce.mockReset().mockResolvedValue({ id: 'notification-1' });
  fakes.state.conversations.splice(0, fakes.state.conversations.length, {
    id: 'conversation-1', channelAccountId: 'channel-1', teamId: 'team-1', customerId: null, contactPhoneHash: null,
    externalContactId: 'contact-1', contactName: 'Test contact', leadId: 'lead-1', assigneeId: 'assignee-1',
    status: 'OPEN', lastMessageAt: null, lastInboundAt: null, unreadCount: 0, team: { strategy: 'MANUAL', maxOpenChats: 10 },
  });
  fakes.state.messages.splice(0);
  fakes.state.leads.splice(0);

  fakes.prisma.channelAccount.findUnique.mockReset().mockResolvedValue(fakes.account);
  fakes.prisma.customer.findFirst.mockReset().mockResolvedValue(null);
  fakes.prisma.conversation.findUnique.mockReset().mockImplementation(async () => fakes.state.conversations[0] ?? null);
  fakes.prisma.conversation.findUniqueOrThrow.mockReset().mockImplementation(async ({ where, include }: any) => {
    const conv = fakes.state.conversations.find((item) => item.id === where.id);
    if (!conv) throw new Error('conversation missing');
    return include?.team ? { ...conv, team: conv.team } : conv;
  });
  fakes.prisma.conversation.create.mockReset().mockImplementation(async ({ data }) => {
    const conv = { id: `conversation-${fakes.state.conversations.length + 1}`, ...data, leadId: null, assigneeId: null, status: 'OPEN', unreadCount: 0, lastInboundAt: null, lastMessageAt: null, team: { strategy: 'MANUAL', maxOpenChats: 10 } };
    fakes.state.conversations.push(conv);
    return conv;
  });
  fakes.prisma.conversation.update.mockReset().mockImplementation(async ({ where, data }) => {
    const conv = fakes.state.conversations.find((item) => item.id === where.id);
    if (fakes.failAfterInsertBeforeConversationUpdate && data.lastInboundAt) throw new Error('simulated conversation update failure');
    if (data.unreadCount?.increment) conv.unreadCount += data.unreadCount.increment;
    Object.assign(conv, Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'unreadCount')));
    return conv;
  });
  fakes.prisma.lead.upsert.mockReset().mockImplementation(async ({ where, create }) => {
    let lead = fakes.state.leads.find((item) => item.conversationId === where.conversationId);
    if (!lead) { lead = { id: `lead-${fakes.state.leads.length + 1}`, ...create }; fakes.state.leads.push(lead); }
    return lead;
  });
  fakes.prisma.message.create.mockReset().mockImplementation(async ({ data }) => {
    if (fakes.failBeforeInsert) throw new Error('simulated failure before insert');
    if (fakes.state.messages.some((item) => item.conversationId === data.conversationId && item.externalMessageId === data.externalMessageId)) throw uniqueError();
    const message = { id: `message-${fakes.state.messages.length + 1}`, ...data };
    fakes.state.messages.push(message);
    return message;
  });
  fakes.prisma.message.findUnique.mockReset().mockImplementation(async ({ where }) =>
    fakes.state.messages.find((item) => item.conversationId === where.conversationId_externalMessageId.conversationId && item.externalMessageId === where.conversationId_externalMessageId.externalMessageId) ?? null);
  fakes.prisma.messageAttachment.findFirst.mockReset().mockResolvedValue(null);
  fakes.prisma.messageAttachment.create.mockReset().mockResolvedValue({ id: 'attachment-1' });
  fakes.prisma.$transaction.mockReset().mockImplementation(async (callback: any) => {
    const snapshot = structuredClone(fakes.state);
    const tx = {
      message: { create: fakes.prisma.message.create },
      conversation: { update: fakes.prisma.conversation.update },
    };
    try {
      const result = await callback(tx);
      if (fakes.failAfterTransaction) {
        fakes.failAfterTransaction = false;
        throw new Error('simulated failure after transaction commit');
      }
      return result;
    } catch (error) {
      if ((error as Error).message === 'simulated failure after transaction commit') throw error;
      // Emulate the database's rollback guarantee for the transaction mock.
      fakes.state.conversations.splice(0, fakes.state.conversations.length, ...snapshot.conversations);
      fakes.state.messages.splice(0, fakes.state.messages.length, ...snapshot.messages);
      fakes.state.leads.splice(0, fakes.state.leads.length, ...snapshot.leads);
      throw error;
    }
  });
});

describe('inbound webhook retry idempotency', () => {
  it('retries successfully after a failure before message insertion', async () => {
    fakes.failBeforeInsert = true;
    await expect(ingestMessage(event)).rejects.toThrow('simulated failure before insert');
    expect(fakes.state.messages).toHaveLength(0);

    fakes.failBeforeInsert = false;
    await ingestMessage(event);

    expect(fakes.state.conversations).toHaveLength(1);
    expect(fakes.state.messages).toHaveLength(1);
    expect(fakes.state.conversations[0].unreadCount).toBe(1);
    expect(fakes.state.conversations[0].lastInboundAt).toEqual(event.timestamp);
  });

  it('rolls back a failure immediately after insert, then retries all conversation updates', async () => {
    fakes.failAfterInsertBeforeConversationUpdate = true;
    await expect(ingestMessage(event)).rejects.toThrow('simulated conversation update failure');
    expect(fakes.state.messages).toHaveLength(0);
    expect(fakes.state.conversations[0].unreadCount).toBe(0);

    fakes.failAfterInsertBeforeConversationUpdate = false;
    await ingestMessage(event);

    expect(fakes.state.conversations).toHaveLength(1);
    expect(fakes.state.messages).toHaveLength(1);
    expect(fakes.state.conversations[0].unreadCount).toBe(1);
    expect(fakes.state.conversations[0].lastMessageAt).toEqual(event.timestamp);
    expect(fakes.state.conversations[0].lastInboundAt).toEqual(event.timestamp);
  });

  it('continues post-insert work after a failure and does not increment unread twice', async () => {
    fakes.failAfterTransaction = true;
    await expect(ingestMessage(event)).rejects.toThrow('simulated failure after transaction commit');
    expect(fakes.state.messages).toHaveLength(1);
    expect(fakes.state.conversations[0].unreadCount).toBe(1);

    fakes.failAfterTransaction = false;
    await ingestMessage(event);

    expect(fakes.state.messages).toHaveLength(1);
    expect(fakes.state.conversations).toHaveLength(1);
    expect(fakes.state.conversations[0].unreadCount).toBe(1);
    expect(fakes.emit).toHaveBeenCalledWith('message.created', expect.objectContaining({ messageId: 'message-1' }));
    expect(fakes.notifyOnce).toHaveBeenCalledWith('assignee-1', expect.any(Object), 'inbound:channel-1:wamid.idempotency-test');
  });

  it('does not duplicate a completed message or conversation on repeated delivery', async () => {
    await ingestMessage(event);
    await ingestMessage(event);

    expect(fakes.state.conversations).toHaveLength(1);
    expect(fakes.state.messages).toHaveLength(1);
    expect(fakes.state.conversations[0].unreadCount).toBe(1);
    expect(fakes.prisma.conversation.create).not.toHaveBeenCalled();
  });

  it('creates a new conversation and lead only once when delivery is repeated', async () => {
    fakes.state.conversations.splice(0);
    await ingestMessage(event);
    await ingestMessage(event);

    expect(fakes.state.conversations).toHaveLength(1);
    expect(fakes.state.leads).toHaveLength(1);
    expect(fakes.state.messages).toHaveLength(1);
    expect(fakes.state.conversations[0].unreadCount).toBe(1);
    expect(fakes.prisma.conversation.create).toHaveBeenCalledOnce();
  });

  it('does not acknowledge media as complete after a download failure and retries attachment work idempotently', async () => {
    const mediaEvent = { ...event, type: 'IMAGE' as const, media: { id: 'media-fixture', mimeType: 'image/png' } };
    fakes.downloadMedia.mockRejectedValueOnce(new Error('simulated media download failure'));

    await expect(ingestMessage(mediaEvent)).rejects.toThrow('simulated media download failure');
    expect(fakes.state.messages).toHaveLength(1);
    expect(fakes.state.conversations[0].unreadCount).toBe(1);
    expect(fakes.prisma.messageAttachment.create).not.toHaveBeenCalled();

    await ingestMessage(mediaEvent);

    expect(fakes.state.messages).toHaveLength(1);
    expect(fakes.state.conversations).toHaveLength(1);
    expect(fakes.state.conversations[0].unreadCount).toBe(1);
    expect(fakes.downloadMedia).toHaveBeenCalledTimes(2);
    expect(fakes.prisma.messageAttachment.create).toHaveBeenCalledOnce();
  });
});
