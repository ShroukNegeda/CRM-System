import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  conversation: {
    id: 'conversation-test', channelAccountId: 'channel-test', teamId: 'team-test', assigneeId: null, externalContactId: '201000000000',
    firstResponseAt: null, lastInboundAt: new Date(),
    channelAccount: { id: 'channel-test', channel: 'WHATSAPP', externalId: 'test-phone-id', status: 'ACTIVE', accessTokenEncrypted: 'ciphertext', wabaId: 'test-waba' },
  },
  message: { id: 'message-test', conversationId: 'conversation-test', direction: 'OUTBOUND' },
  prisma: {
    conversation: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
    message: { create: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn() },
  },
  sendText: vi.fn(),
  emit: vi.fn(),
}));

vi.mock('../src/common/prisma.js', () => ({ prisma: mocks.prisma, Prisma: {} }));
vi.mock('../src/common/events.js', () => ({ bus: { on: vi.fn(), emit: mocks.emit } }));
vi.mock('../src/common/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../src/common/settings.js', () => ({ getSetting: vi.fn().mockResolvedValue(24) }));
vi.mock('../src/common/storage.js', () => ({ putFile: vi.fn() }));
vi.mock('../src/common/phone.js', () => ({ encryptPhone: vi.fn(), phoneHash: vi.fn() }));
vi.mock('../src/modules/notifications/notifications.js', () => ({ notify: vi.fn() }));
vi.mock('../src/modules/channels/providers.js', () => ({
  credsOf: vi.fn(() => ({ externalId: 'test-phone-id', accessToken: 'test-access-token', wabaId: 'test-waba' })),
  providerFor: vi.fn(() => ({ sendText: mocks.sendText })),
}));

import { sendOutbound } from '../src/modules/channels/conversation.service.js';

beforeEach(() => {
  mocks.conversation.lastInboundAt = new Date();
  mocks.prisma.conversation.findUniqueOrThrow.mockReset().mockResolvedValue(mocks.conversation);
  mocks.prisma.conversation.update.mockReset().mockResolvedValue(mocks.conversation);
  mocks.prisma.message.create.mockReset().mockResolvedValue(mocks.message);
  mocks.prisma.message.update.mockReset().mockResolvedValue(mocks.message);
  mocks.prisma.message.findUniqueOrThrow.mockReset().mockResolvedValue(mocks.message);
  mocks.sendText.mockReset().mockResolvedValue({ externalId: 'wamid.reply-test' });
  mocks.emit.mockReset();
});

describe('WhatsApp REST reply without Socket.IO', () => {
  it('sends through the provider and persists the reply without a Socket.IO dependency', async () => {
    const result = await sendOutbound('conversation-test', { kind: 'text', text: 'Test reply' }, 'user-test');
    expect(mocks.sendText).toHaveBeenCalledWith(
      { externalId: 'test-phone-id', accessToken: 'test-access-token', wabaId: 'test-waba' },
      '201000000000',
      'Test reply',
    );
    expect(mocks.prisma.message.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { externalMessageId: 'wamid.reply-test', deliveryStatus: 'SENT' },
    }));
    expect(result).toBe(mocks.message);
    expect(mocks.emit).toHaveBeenCalledWith('message.created', expect.objectContaining({ direction: 'OUTBOUND' }));
  });
});
