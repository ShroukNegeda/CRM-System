import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { audit } from '../../common/audit.js';
import { bus } from '../../common/events.js';
import { BadRequest, Forbidden, NotFound, Unprocessable } from '../../common/errors.js';
import { phoneHash } from '../../common/phone.js';
import { prisma } from '../../common/prisma.js';
import { created, noContent, ok } from '../../common/response.js';
import { getSetting } from '../../common/settings.js';
import { actorOf, authenticate, h, q, requirePermission, validate } from '../../middleware/http.js';
import { pageQuery, paginateArgs, pageResult } from '../../middleware/pagination.js';
import { can, scopeWhere, type Actor } from '../rbac/policy.js';
import { notify } from '../notifications/notifications.js';
import { recordAssignment, sendOutbound, windowOpen } from '../channels/conversation.service.js';
import { credsOf, providerFor } from '../channels/providers.js';
import { setPresence } from '../presence/presence.service.js';
import { conversationDto, messageDto, noteDto } from './serializers.js';

export const inboxRouter = Router();
inboxRouter.use(authenticate);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const cInclude = { channelAccount: true, assignee: { select: { id: true, fullName: true } }, team: { select: { id: true, name: true } }, messages: { orderBy: { sentAt: 'desc' as const }, take: 1, select: { body: true } } };

/** Every conversation lookup goes through scopeWhere → another team's chat is simply "not found". */
export async function getScopedConversation(a: Actor, id: string) {
  const c = await prisma.conversation.findFirst({ where: { id, ...scopeWhere(a, 'conversation') }, include: cInclude });
  if (!c) throw NotFound();
  return c;
}

inboxRouter.get('/conversations', requirePermission('conversation.read.own', 'conversation.read.team', 'conversation.read.all'), validate({
  query: pageQuery.extend({
    channel: z.enum(['WHATSAPP', 'MESSENGER']).optional(), channelAccountId: z.string().optional(), status: z.enum(['OPEN', 'PENDING', 'ESCALATED', 'CLOSED']).optional(),
    qualification: z.enum(['UNSET', 'POTENTIAL', 'NOT_POTENTIAL']).optional(), assigneeId: z.string().optional(), unassigned: z.coerce.boolean().optional(),
    unread: z.coerce.boolean().optional(), escalated: z.coerce.boolean().optional(), search: z.string().optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional(),
  }),
}), h(async (req, res) => {
  const a = actorOf(req); const f = q(req);
  const and: any[] = [scopeWhere(a, 'conversation')];
  if (f.channel) and.push({ channelAccount: { channel: f.channel } });
  if (f.channelAccountId) and.push({ channelAccountId: f.channelAccountId });
  if (f.status) and.push({ status: f.status });
  if (f.qualification) and.push({ qualification: f.qualification });
  if (f.unassigned) and.push({ assigneeId: null }); else if (f.assigneeId) and.push({ assigneeId: f.assigneeId });
  if (f.unread) and.push({ unreadCount: { gt: 0 } });
  if (f.escalated) and.push({ isEscalated: true });
  if (f.from || f.to) and.push({ lastMessageAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } });
  if (f.search) {
    const digits = f.search.replace(/\D/g, '');
    and.push({ OR: [
      { contactName: { contains: f.search, mode: 'insensitive' } },
      { messages: { some: { body: { contains: f.search, mode: 'insensitive' } } } },
      // Phone search is hash-based; results are still returned masked for unauthorised roles.
      ...(digits.length >= 7 ? [{ contactPhoneHash: phoneHash(f.search) }] : []),
    ] });
  }
  const rows = await prisma.conversation.findMany({ where: { AND: and }, include: cInclude, orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }], ...paginateArgs(f.cursor, f.limit) });
  const { items, nextCursor } = pageResult(rows, f.limit);
  ok(res, items.map((c) => conversationDto(a, c)), { nextCursor });
}));

inboxRouter.get('/conversations/:id', h(async (req, res) => {
  const a = actorOf(req); const c = await getScopedConversation(a, String(req.params.id));
  ok(res, conversationDto(a, c, { windowOpen: await windowOpen(c) }));
}));
inboxRouter.get('/conversations/:id/messages', validate({ query: pageQuery }), h(async (req, res) => {
  const a = actorOf(req); const f = q(req); const c = await getScopedConversation(a, String(req.params.id));
  const rows = await prisma.message.findMany({ where: { conversationId: c.id }, include: { attachments: true }, orderBy: [{ sentAt: 'desc' }, { id: 'asc' }], ...paginateArgs(f.cursor, f.limit) });
  const { items, nextCursor } = pageResult(rows, f.limit);
  ok(res, items.map(messageDto), { nextCursor });
}));
inboxRouter.post('/conversations/:id/read', h(async (req, res) => {
  const c = await getScopedConversation(actorOf(req), String(req.params.id));
  await prisma.conversation.update({ where: { id: c.id }, data: { unreadCount: 0 } });
  noContent(res);
}));

// ---- send ----
async function assertCanReply(a: Actor, c: { assigneeId: string | null }) {
  if (!can(a, 'conversation.reply')) throw Forbidden('Missing permission: conversation.reply');
}
// Authorize before Multer buffers a potentially large upload in memory.
const authorizeMediaReply = h(async (req, _res, next) => {
  const a = actorOf(req);
  const c = await getScopedConversation(a, String(req.params.id));
  await assertCanReply(a, c);
  next();
});
inboxRouter.post('/conversations/:id/messages', validate({ body: z.object({ text: z.string().min(1).max(4000) }) }), h(async (req, res) => {
  const a = actorOf(req); const c = await getScopedConversation(a, String(req.params.id)); await assertCanReply(a, c);
  created(res, messageDto(await sendOutbound(c.id, { kind: 'text', text: req.body.text }, a.id)));
}));
inboxRouter.post('/conversations/:id/messages/media', authorizeMediaReply, upload.single('file'), h(async (req, res) => {
  const a = actorOf(req); const c = await getScopedConversation(a, String(req.params.id)); await assertCanReply(a, c);
  if (!req.file) throw BadRequest('file is required');
  const m = await sendOutbound(c.id, { kind: 'media', data: req.file.buffer, mimeType: req.file.mimetype, filename: req.file.originalname, caption: req.body?.caption }, a.id);
  created(res, messageDto(await prisma.message.findUniqueOrThrow({ where: { id: m.id }, include: { attachments: true } })));
}));
export const templateMessageBody = z.object({ name: z.string().min(1), language: z.string().default('en'), params: z.array(z.string().max(1000)).max(50).optional() });
inboxRouter.post('/conversations/:id/messages/template', validate({ body: templateMessageBody }), h(async (req, res) => {
  const a = actorOf(req); const c = await getScopedConversation(a, String(req.params.id)); await assertCanReply(a, c);
  created(res, messageDto(await sendOutbound(c.id, { kind: 'template', ...req.body }, a.id)));
}));

inboxRouter.get('/conversations/:id/templates', h(async (req, res) => {
  const a = actorOf(req); const c = await getScopedConversation(a, String(req.params.id));
  const acc = await prisma.channelAccount.findUniqueOrThrow({ where: { id: c.channelAccountId } });
  const list = (await providerFor(acc.channel).listTemplates?.(credsOf(acc)).catch(() => [])) ?? [];
  ok(res, list.filter((t) => t.status === 'APPROVED'));
}));

// ---- internal notes (never reach the customer: separate table, no outbound path) ----
inboxRouter.get('/conversations/:id/notes', requirePermission('conversation.note.read'), h(async (req, res) => {
  const c = await getScopedConversation(actorOf(req), String(req.params.id));
  ok(res, (await prisma.conversationNote.findMany({ where: { conversationId: c.id }, orderBy: { createdAt: 'asc' } })).map(noteDto));
}));
inboxRouter.post('/conversations/:id/notes', requirePermission('conversation.note.create'), validate({ body: z.object({ body: z.string().min(1).max(4000) }) }), h(async (req, res) => {
  const a = actorOf(req); const c = await getScopedConversation(a, String(req.params.id));
  const n = await prisma.conversationNote.create({ data: { conversationId: c.id, authorId: a.id, body: req.body.body } });
  bus.emit('conversation.updated', { conversationId: c.id, teamId: c.teamId, assigneeId: c.assigneeId });
  created(res, noteDto(n));
}));

// ---- qualification ----
inboxRouter.patch('/conversations/:id/qualification', requirePermission('conversation.qualify'), validate({ body: z.object({ qualification: z.enum(['UNSET', 'POTENTIAL', 'NOT_POTENTIAL']) }) }), h(async (req, res) => {
  const a = actorOf(req); const c = await getScopedConversation(a, String(req.params.id));
  await prisma.$transaction([
    prisma.conversation.update({ where: { id: c.id }, data: { qualification: req.body.qualification } }),
    ...(c.leadId ? [prisma.lead.update({ where: { id: c.leadId }, data: { qualification: req.body.qualification, status: req.body.qualification === 'POTENTIAL' ? 'QUALIFIED' : undefined } })] : []),
  ]);
  await audit({ actorId: a.id, action: 'conversation.qualify', entityType: 'Conversation', entityId: c.id, before: { q: c.qualification }, after: req.body, req });
  bus.emit('conversation.updated', { conversationId: c.id, teamId: c.teamId, assigneeId: c.assigneeId });
  ok(res, { qualification: req.body.qualification });
}));
inboxRouter.patch('/conversations/:id/status', validate({ body: z.object({ status: z.enum(['OPEN', 'PENDING', 'CLOSED']) }) }), h(async (req, res) => {
  const a = actorOf(req); const c = await getScopedConversation(a, String(req.params.id)); await assertCanReply(a, c);
  await prisma.conversation.update({ where: { id: c.id }, data: { status: req.body.status } });
  bus.emit('conversation.updated', { conversationId: c.id, teamId: c.teamId, assigneeId: c.assigneeId });
  ok(res, { status: req.body.status });
}));

// ---- manual assignment (leader / admin) ----
inboxRouter.post('/conversations/:id/assign', requirePermission('conversation.assign'), validate({ body: z.object({ userId: z.string().nullable(), reason: z.string().optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const c = await getScopedConversation(a, String(req.params.id));
  if (req.body.userId) {
    const u = await prisma.user.findUnique({ where: { id: req.body.userId } });
    if (!u || u.status !== 'ACTIVE') throw BadRequest('Target user is not active');
    if (u.teamId !== c.teamId && !can(a, 'file.reassign.all')) throw Forbidden('Target must belong to the conversation team');
  }
  const prev = await recordAssignment(c.id, req.body.userId, a.id, req.body.reason ?? 'manual');
  bus.emit('conversation.assigned', { conversationId: c.id, teamId: c.teamId, toUserId: req.body.userId, fromUserId: prev.assigneeId });
  if (req.body.userId) await notify(req.body.userId, { type: 'conversation.assigned', title: 'Conversation assigned to you', entityType: 'Conversation', entityId: c.id });
  await audit({ actorId: a.id, action: 'conversation.assign', entityType: 'Conversation', entityId: c.id, before: { assigneeId: prev.assigneeId }, after: { assigneeId: req.body.userId }, req });
  noContent(res);
}));
inboxRouter.get('/conversations/:id/assignments', requirePermission('conversation.assign'), h(async (req, res) => {
  const c = await getScopedConversation(actorOf(req), String(req.params.id));
  ok(res, await prisma.conversationAssignmentHistory.findMany({ where: { conversationId: c.id }, orderBy: { createdAt: 'desc' } }));
}));

// ---- help request → leader ----
inboxRouter.post('/conversations/:id/help-request', requirePermission('conversation.help.request'), validate({ body: z.object({ note: z.string().max(1000).optional() }) }), h(async (req, res) => {
  const a = actorOf(req); const c = await getScopedConversation(a, String(req.params.id));
  const team = await prisma.team.findUniqueOrThrow({ where: { id: c.teamId } });
  const dueAt = new Date(Date.now() + 15 * 60 * 1000);
  const hr = await prisma.$transaction(async (tx) => {
    const r = await tx.helpRequest.create({ data: { conversationId: c.id, requestedById: a.id, leaderId: team.leaderId, note: req.body.note } });
    await tx.conversation.update({ where: { id: c.id }, data: { isEscalated: true, escalatedAt: new Date(), status: 'ESCALATED' } });
    await tx.slaTimer.create({ data: { type: 'HELP_REQUEST', entityType: 'HelpRequest', entityId: r.id, dueAt } });
    return r;
  });
  if (team.leaderId) await notify(team.leaderId, { type: 'help.requested', title: `${a.fullName} needs help in a chat`, body: req.body.note, entityType: 'Conversation', entityId: c.id });
  bus.emit('help.requested', { conversationId: c.id, teamId: c.teamId, leaderId: team.leaderId });
  created(res, hr);
}));
inboxRouter.get('/help-requests', requirePermission('conversation.help.handle'), h(async (req, res) => {
  const a = actorOf(req);
  ok(res, await prisma.helpRequest.findMany({ where: { status: { not: 'RESOLVED' }, conversation: scopeWhere(a, 'conversation') }, orderBy: { requestedAt: 'desc' }, take: 100 }));
}));
inboxRouter.post('/help-requests/:id/:action(accept|resolve)', requirePermission('conversation.help.handle'), validate({ body: z.object({ takeOver: z.boolean().optional() }).optional() }), h(async (req, res) => {
  const a = actorOf(req);
  const hr = await prisma.helpRequest.findFirst({ where: { id: String(req.params.id), conversation: scopeWhere(a, 'conversation') } });
  if (!hr) throw NotFound();
  const accept = req.params.action === 'accept';
  await prisma.$transaction(async (tx) => {
    await tx.helpRequest.update({ where: { id: hr.id }, data: { status: accept ? 'ACCEPTED' : 'RESOLVED', respondedAt: hr.respondedAt ?? new Date(), leaderId: a.id } });
    if (!accept) {
      await tx.conversation.update({ where: { id: hr.conversationId }, data: { isEscalated: false, status: 'OPEN' } });
      await tx.slaTimer.updateMany({ where: { type: 'HELP_REQUEST', entityId: hr.id, status: { in: ['RUNNING', 'REMINDED'] } }, data: { status: 'DONE', resolvedAt: new Date() } });
    }
  });
  if (accept && req.body?.takeOver) await recordAssignment(hr.conversationId, a.id, a.id, 'leader takeover');
  await notify(hr.requestedById, { type: accept ? 'help.accepted' : 'help.resolved', title: accept ? 'Your leader joined the chat' : 'Help request resolved', entityType: 'Conversation', entityId: hr.conversationId });
  noContent(res);
}));

// ---- presence ----
inboxRouter.patch('/presence', validate({ body: z.object({ status: z.enum(['ONLINE', 'BUSY']) }) }), h(async (req, res) => { await setPresence(actorOf(req).id, req.body.status); noContent(res); }));
/** Leader board: who is online / busy / idle / in a chat, last reply and average first-response time; slow responders flagged. */
inboxRouter.get('/presence/team', requirePermission('presence.read.team', 'presence.read.all'), h(async (req, res) => {
  const a = actorOf(req);
  const teamId = can(a, 'presence.read.all') ? (typeof req.query.teamId === 'string' ? req.query.teamId : a.teamId) : a.teamId;
  if (!teamId) return ok(res, []);
  const slow = await getSetting<number>('slow_responder_seconds');
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const members = await prisma.user.findMany({ where: { teamId, status: 'ACTIVE' }, select: { id: true, fullName: true, presence: true, lastSeenAt: true, isTeamLeader: true } });
  const out = [];
  for (const m of members) {
    const [open, answered, lastOut] = await Promise.all([
      prisma.conversation.count({ where: { assigneeId: m.id, status: { not: 'CLOSED' } } }),
      prisma.conversation.findMany({ where: { assigneeId: m.id, firstResponseAt: { not: null }, createdAt: { gte: since } }, select: { createdAt: true, firstResponseAt: true }, take: 200 }),
      prisma.message.findFirst({ where: { senderUserId: m.id, direction: 'OUTBOUND' }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } }),
    ]);
    const avg = answered.length ? Math.round(answered.reduce((s, c) => s + (c.firstResponseAt!.getTime() - c.createdAt.getTime()) / 1000, 0) / answered.length) : null;
    const recentlyReplied = lastOut && Date.now() - lastOut.sentAt.getTime() < 5 * 60 * 1000;
    out.push({ ...m, openChats: open, activity: m.presence === 'OFFLINE' ? 'OFFLINE' : recentlyReplied ? 'IN_CHAT' : m.presence === 'IDLE' ? 'IDLE' : open ? 'HAS_OPEN_CHATS' : 'FREE', lastReplyAt: lastOut?.sentAt ?? null, avgFirstResponseSeconds: avg, isSlow: avg !== null && avg > slow });
  }
  ok(res, out);
}));
export { Unprocessable };
