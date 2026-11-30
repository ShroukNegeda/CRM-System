import { bus } from '../../common/events.js';
import { logger } from '../../common/logger.js';
import { prisma, Prisma } from '../../common/prisma.js';
import { putFile } from '../../common/storage.js';
import { encryptPhone, phoneHash } from '../../common/phone.js';
import { getSetting } from '../../common/settings.js';
import { AppError, Unprocessable } from '../../common/errors.js';
import { notify, notifyOnce } from '../notifications/notifications.js';
import { credsOf, providerFor, type InboundMessage, type InboundStatus } from './providers.js';

const ORDER = ['QUEUED', 'SENT', 'DELIVERED', 'READ'];

// ======================= INBOUND =======================
export async function ingestMessage(ev: InboundMessage) {
  const acc = await prisma.channelAccount.findUnique({ where: { channel_externalId: { channel: ev.channel, externalId: ev.accountExternalId } } });
  if (!acc || acc.status === 'DISABLED') { logger.warn({ ext: ev.accountExternalId }, 'inbound for unknown/disabled channel'); return null; }

  // Find or create the conversation (unique per channel account + contact → no duplicate leads/chats).
  let conv = await prisma.conversation.findUnique({ where: { channelAccountId_externalContactId: { channelAccountId: acc.id, externalContactId: ev.contactId } } });
  let isNew = false;
  if (!conv) {
    let displayName = ev.contactName;
    if (!displayName && ev.channel === 'MESSENGER') {
      try { displayName = await providerFor('MESSENGER').getProfileName?.(credsOf(acc), ev.contactId); } catch (err) { logger.warn({ err }, 'profile lookup failed'); }
    }
    const contactPhoneEnc = ev.phone ? encryptPhone(ev.phone) : null;
    const contactPhoneHash = ev.phone ? phoneHash(ev.phone) : null;
    const matchedCustomer = contactPhoneHash ? await prisma.customer.findFirst({ where: { teamId: acc.teamId, phoneHash: contactPhoneHash }, select: { id: true } }) : null;
    try {
      conv = await prisma.conversation.create({
        data: {
          channelAccountId: acc.id, teamId: acc.teamId, externalContactId: ev.contactId, contactName: displayName, customerId: matchedCustomer?.id,
          contactPhoneEnc, contactPhoneHash,
        },
      });
      isNew = true;
    } catch (e: any) {
      if (e?.code !== 'P2002') throw e;
      conv = await prisma.conversation.findUniqueOrThrow({ where: { channelAccountId_externalContactId: { channelAccountId: acc.id, externalContactId: ev.contactId } } });
    }
  } else if (ev.contactName && !conv.contactName) {
    conv = await prisma.conversation.update({ where: { id: conv.id }, data: { contactName: ev.contactName } });
  }
  if (!conv.customerId && conv.contactPhoneHash) {
    const matchedCustomer = await prisma.customer.findFirst({ where: { teamId: conv.teamId, phoneHash: conv.contactPhoneHash }, select: { id: true } });
    if (matchedCustomer) conv = await prisma.conversation.update({ where: { id: conv.id }, data: { customerId: matchedCustomer.id } });
  }

  // Repair a conversation whose prior processing stopped between conversation
  // creation and Lead creation. The unique conversationId makes this safe when
  // Meta redelivers the same event or multiple workers race.
  if (!conv.leadId) {
    let campaignId: string | null = null;
    if (ev.referral?.campaignId) campaignId = (await prisma.adCampaign.findUnique({ where: { id: ev.referral.campaignId } }))?.id ?? null;
    const lead = await prisma.lead.upsert({
      where: { conversationId: conv.id },
      update: {},
      create: { conversationId: conv.id, teamId: acc.teamId, channelAccountId: acc.id, campaignId, adId: ev.referral?.adId },
    });
    conv = await prisma.conversation.update({ where: { id: conv.id }, data: { leadId: lead.id } });
  }

  // Keep the unique message insert and the corresponding conversation counters
  // in one transaction. A failure between these writes must leave neither half
  // committed, so a webhook retry can safely perform both again.
  const conversationId = conv.id;
  const conversationStatus = conv.status;
  let message;
  let messageWasCreated = false;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const createdMessage = await tx.message.create({
        data: { conversationId, direction: 'INBOUND', type: ev.type, body: ev.body, externalMessageId: ev.messageId, deliveryStatus: 'DELIVERED', sentAt: ev.timestamp },
      });
      const updatedConversation = await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: ev.timestamp, lastInboundAt: ev.timestamp, unreadCount: { increment: 1 }, status: conversationStatus === 'CLOSED' ? 'OPEN' : undefined },
      });
      return { message: createdMessage, conversation: updatedConversation };
    });
    message = result.message;
    conv = result.conversation;
    messageWasCreated = true;
  } catch (e: any) {
    if (e?.code !== 'P2002') throw e;
    // A duplicate is not a completed ingest: earlier work may have committed
    // while later work failed. Continue below without incrementing unread twice.
    const existing = await prisma.message.findUnique({
      where: { conversationId_externalMessageId: { conversationId: conv.id, externalMessageId: ev.messageId } },
    });
    if (!existing) throw e;
    message = existing;
    conv = await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } });
  }

  if (ev.media) {
    try {
      const existingAttachment = await prisma.messageAttachment.findFirst({ where: { messageId: message.id }, select: { id: true } });
      if (!existingAttachment) {
        const dl = await providerFor(ev.channel).downloadMedia(credsOf(acc), ev.media);
        if (!dl) throw new AppError(502, 'MEDIA_DOWNLOAD_FAILED', 'Inbound media could not be downloaded');
        const stored = await putFile(dl.data, dl.mimeType, 'chat');
        await prisma.messageAttachment.create({ data: { messageId: message.id, storageKey: stored.key, mimeType: stored.mimeType, size: stored.size, originalName: ev.media.filename } });
      }
    } catch (err) {
      logger.warn({ err }, 'media download failed');
      // Leave the durable webhook event retryable. A successful ack here would
      // permanently mark the message processed while its attachment is absent.
      throw err;
    }
  }

  if (isNew) {
    await autoAssign(conv.id);
  } else if (!conv.assigneeId) {
    await autoAssign(conv.id);
  }
  const fresh = await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } });
  bus.emit('message.created', { conversationId: conv.id, messageId: message.id, teamId: fresh.teamId, assigneeId: fresh.assigneeId, direction: 'INBOUND' });
  if (fresh.assigneeId) {
    const notification = { type: 'conversation.new_message', title: 'New message', body: fresh.contactName ?? 'Customer', entityType: 'Conversation', entityId: fresh.id };
    await notifyOnce(fresh.assigneeId, notification, `inbound:${acc.id}:${ev.messageId}`);
  }
  return { conversationId: conv.id, messageId: message.id, isNew, duplicate: !messageWasCreated };
}

export async function applyStatus(ev: InboundStatus) {
  if (ev.messageId.startsWith('__watermark__')) return;
  const acc = await prisma.channelAccount.findUnique({ where: { channel_externalId: { channel: ev.channel, externalId: ev.accountExternalId } } });
  if (!acc) return;
  const msg = await prisma.message.findFirst({ where: { externalMessageId: ev.messageId, conversation: { channelAccountId: acc.id } }, include: { conversation: true } });
  if (!msg) return;
  const forward = ev.status === 'FAILED' || ORDER.indexOf(ev.status) > ORDER.indexOf(msg.deliveryStatus);
  if (!forward) return;
  await prisma.message.update({ where: { id: msg.id }, data: { deliveryStatus: ev.status, errorCode: ev.errorCode } });
  bus.emit('message.status', { conversationId: msg.conversationId, messageId: msg.id, teamId: msg.conversation.teamId, assigneeId: msg.conversation.assigneeId, status: ev.status });
}

// ======================= OUTBOUND =======================
export type OutboundInput =
  | { kind: 'text'; text: string }
  | { kind: 'media'; data: Buffer; mimeType: string; filename?: string; caption?: string }
  | { kind: 'template'; name: string; language: string; params?: string[] };

export async function windowOpen(conv: { lastInboundAt: Date | null }) {
  const hrs = await getSetting<number>('whatsapp_window_hours');
  return !!conv.lastInboundAt && Date.now() - conv.lastInboundAt.getTime() < hrs * 3600 * 1000;
}

export async function sendOutbound(conversationId: string, input: OutboundInput, senderUserId: string | null, opts: { isSystem?: boolean } = {}) {
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, include: { channelAccount: true } });
  const acc = conv.channelAccount;
  if (acc.status === 'DISABLED') throw Unprocessable('CHANNEL_DISABLED', 'This channel is disabled');
  if (input.kind !== 'template' && !(await windowOpen(conv))) {
    throw Unprocessable('WINDOW_CLOSED', 'The 24-hour messaging window is closed. Send an approved template message instead.');
  }
  const provider = providerFor(acc.channel);
  const to = acc.channel === 'WHATSAPP' ? conv.externalContactId : conv.externalContactId;
  const msg = await prisma.message.create({
    data: {
      conversationId, direction: 'OUTBOUND', senderUserId, isSystem: !!opts.isSystem, deliveryStatus: 'QUEUED',
      type: input.kind === 'text' ? 'TEXT' : input.kind === 'template' ? 'TEMPLATE' : input.mimeType.startsWith('image/') ? 'IMAGE' : input.mimeType.startsWith('audio/') ? 'AUDIO' : input.mimeType.startsWith('video/') ? 'VIDEO' : 'DOCUMENT',
      body: input.kind === 'text' ? input.text : input.kind === 'template' ? `[template:${input.name}]` : input.caption ?? input.filename,
    },
  });
  if (input.kind === 'media') {
    const stored = await putFile(input.data, input.mimeType, 'chat');
    await prisma.messageAttachment.create({ data: { messageId: msg.id, storageKey: stored.key, mimeType: stored.mimeType, size: stored.size, originalName: input.filename } });
  }
  try {
    const creds = credsOf(acc);
    const r = input.kind === 'text' ? await provider.sendText(creds, to, input.text)
      : input.kind === 'media' ? await provider.sendMedia(creds, to, input)
      : await provider.sendTemplate!(creds, to, input);
    await prisma.message.update({ where: { id: msg.id }, data: { externalMessageId: r.externalId, deliveryStatus: 'SENT' } });
  } catch (err: any) {
    const code = err instanceof AppError ? err.code : 'SEND_FAILED';
    await prisma.message.update({ where: { id: msg.id }, data: { deliveryStatus: 'FAILED', errorCode: code } });
    if (err instanceof AppError && err.status === 401) {
      await prisma.channelAccount.update({ where: { id: acc.id }, data: { status: 'NEEDS_ATTENTION', lastError: err.message } });
      const admins = await prisma.user.findMany({ where: { status: 'ACTIVE', role: { name: 'Super Admin' } }, select: { id: true } });
      for (const a of admins) await notify(a.id, { type: 'channel.needs_attention', title: `Channel ${acc.displayName} needs attention`, body: err.message, entityType: 'ChannelAccount', entityId: acc.id });
    }
  }
  const now = new Date();
  await prisma.conversation.update({
    where: { id: conversationId },
    data: { lastMessageAt: now, ...(senderUserId && !conv.firstResponseAt ? { firstResponseAt: now } : {}) },
  });
  const final = await prisma.message.findUniqueOrThrow({ where: { id: msg.id } });
  bus.emit('message.created', { conversationId, messageId: msg.id, teamId: conv.teamId, assigneeId: conv.assigneeId, direction: 'OUTBOUND' });
  return final;
}

// ======================= ASSIGNMENT (Phase 10) =======================
/** Candidates: active, non-leader team members who can handle chats and are ONLINE and below the open-chat cap. */
async function candidates(teamId: string, maxOpen: number) {
  const agents = await prisma.user.findMany({
    where: { teamId, status: 'ACTIVE', isTeamLeader: false, presence: 'ONLINE', role: { permissions: { some: { permission: { key: 'conversation.read.own' } } } } },
    select: { id: true },
  });
  const rows = [];
  for (const a of agents) {
    const open = await prisma.conversation.count({ where: { assigneeId: a.id, status: { not: 'CLOSED' } } });
    if (open >= maxOpen) continue;
    const last = await prisma.conversationAssignmentHistory.findFirst({ where: { toUserId: a.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    rows.push({ id: a.id, open, last: last?.createdAt.getTime() ?? 0 });
  }
  return rows;
}
export async function recordAssignment(conversationId: string, toUserId: string | null, byUserId: string | null, reason: string, batchId?: string, tx: Prisma.TransactionClient | typeof prisma = prisma) {
  const conv = await tx.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  await tx.conversation.update({ where: { id: conversationId }, data: { assigneeId: toUserId } });
  await tx.conversationAssignmentHistory.create({ data: { conversationId, fromUserId: conv.assigneeId, toUserId, byUserId, reason, batchId } });
  if (conv.leadId) await tx.lead.update({ where: { id: conv.leadId }, data: { ownerId: toUserId } });
  return conv;
}
export async function autoAssign(conversationId: string) {
  const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, include: { team: true } });
  if (conv.assigneeId || conv.team.strategy === 'MANUAL') return null;
  const list = await candidates(conv.teamId, conv.team.maxOpenChats);
  if (!list.length) return null; // stays in the team's unassigned queue (visible to the leader)
  list.sort(conv.team.strategy === 'LEAST_LOADED' ? (a, b) => a.open - b.open || a.last - b.last : (a, b) => a.last - b.last || a.open - b.open);
  const pick = list[0].id;
  await recordAssignment(conversationId, pick, null, `auto:${conv.team.strategy}`);
  bus.emit('conversation.assigned', { conversationId, teamId: conv.teamId, toUserId: pick, fromUserId: null });
  await notify(pick, { type: 'conversation.assigned', title: 'New conversation assigned', body: conv.contactName ?? undefined, entityType: 'Conversation', entityId: conversationId });
  return pick;
}
/** When an agent comes online, hand out waiting (unassigned) chats of his team. */
export async function drainUnassigned(teamId: string) {
  const waiting = await prisma.conversation.findMany({ where: { teamId, assigneeId: null, status: { not: 'CLOSED' } }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true } });
  for (const c of waiting) if (!(await autoAssign(c.id))) break;
}
bus.on('presence.changed', ({ teamId, status }) => { if (teamId && status === 'ONLINE') void drainUnassigned(teamId).catch((e) => logger.error({ e }, 'drain failed')); });
