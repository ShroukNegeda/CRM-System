import { decryptPhone, maskPhone } from '../../common/phone.js';
import { signDownload } from '../../common/storage.js';
import { canViewFullPhone, type Actor } from '../rbac/policy.js';

/** The ONLY place a stored phone becomes a string for clients. Unauthorised actors always get the masked form. */
export function presentPhone(actor: Actor, enc: string | null | undefined, teamId: string | null | undefined): string | null {
  if (!enc) return null;
  const raw = decryptPhone(enc);
  return canViewFullPhone(actor, teamId) ? raw : maskPhone(raw);
}

export function conversationDto(actor: Actor, c: any, extra: { windowOpen?: boolean } = {}) {
  return {
    id: c.id, channel: c.channelAccount?.channel, channelAccount: c.channelAccount ? { id: c.channelAccount.id, displayName: c.channelAccount.displayName } : undefined,
    teamId: c.teamId, team: c.team ? { id: c.team.id, name: c.team.name } : undefined,
    contactName: c.contactName, phone: presentPhone(actor, c.contactPhoneEnc, c.teamId),
    assignee: c.assignee ? { id: c.assignee.id, fullName: c.assignee.fullName } : null, assigneeId: c.assigneeId,
    status: c.status, qualification: c.qualification, lastMessageAt: c.lastMessageAt, unreadCount: c.unreadCount,
    isEscalated: c.isEscalated, leadId: c.leadId, customerId: c.customerId,
    lastMessagePreview: c.messages?.[0]?.body ?? undefined, ...extra,
  };
}
export function messageDto(m: any) {
  return {
    id: m.id, direction: m.direction, type: m.type, body: m.body, deliveryStatus: m.deliveryStatus, errorCode: m.errorCode,
    senderUserId: m.senderUserId, isSystem: m.isSystem, sentAt: m.sentAt,
    attachments: (m.attachments ?? []).map((a: any) => ({ id: a.id, mimeType: a.mimeType, size: a.size, name: a.originalName, url: `/api/media/${signDownload(a.storageKey, 300, a.mimeType)}` })),
  };
}
export const noteDto = (n: any) => ({ id: n.id, authorId: n.authorId, body: n.body, createdAt: n.createdAt, isInternal: true });
