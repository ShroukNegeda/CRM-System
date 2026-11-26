import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { config } from '../common/config.js';
import { bus } from '../common/events.js';
import { logger } from '../common/logger.js';
import { loadActor, scopeOf } from '../modules/rbac/policy.js';
import { getSetting } from '../common/settings.js';
import { setPresence } from '../modules/presence/presence.service.js';
import { prisma } from '../common/prisma.js';

let io: Server | null = null;
const connections = new Map<string, number>();
const offlineTimers = new Map<string, NodeJS.Timeout>();
const OFFLINE_GRACE_MS = config.isTest ? 50 : 8000;

/**
 * Rooms:  user:<id>  — every socket of that user
 *         team:<id>  — team leaders (scope >= team) only
 *         admin      — scope >= department
 * Payloads NEVER contain customer phone numbers; clients re-fetch scoped, masked data over REST.
 */
export function initSocket(server: HttpServer) {
  io = new Server(server, { cors: { origin: config.corsOrigins, credentials: true } });
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token as string | undefined;
      if (!token) return next(new Error('unauthorized'));
      const p: any = jwt.verify(token, config.JWT_ACCESS_SECRET, { audience: 'access' });
      const actor = await loadActor(p.sub);
      if (!actor) return next(new Error('unauthorized'));
      (socket.data as any).actor = actor;
      next();
    } catch { next(new Error('unauthorized')); }
  });
  io.on('connection', async (socket) => {
    const actor = (socket.data as any).actor;
    socket.join(`user:${actor.id}`);
    const cs = scopeOf(actor, 'conversation.read');
    if ((cs === 'team' || cs === 'department' || cs === 'all') && actor.teamId) socket.join(`team:${actor.teamId}`);
    if (cs === 'department' || cs === 'all') socket.join('admin');
    clearTimeout(offlineTimers.get(actor.id));
    connections.set(actor.id, (connections.get(actor.id) ?? 0) + 1);
    const u = await prisma.user.findUnique({ where: { id: actor.id }, select: { presence: true } });
    if (u && (u.presence === 'OFFLINE' || u.presence === 'IDLE')) await setPresence(actor.id, 'ONLINE');
    socket.on('presence:idle', () => void setPresence(actor.id, 'IDLE'));
    socket.on('presence:active', async () => {
      const cur = await prisma.user.findUnique({ where: { id: actor.id }, select: { presence: true } });
      if (cur?.presence === 'IDLE') await setPresence(actor.id, 'ONLINE');
    });
    socket.on('disconnect', () => {
      const n = (connections.get(actor.id) ?? 1) - 1;
      if (n <= 0) {
        connections.delete(actor.id);
        offlineTimers.set(actor.id, setTimeout(() => void setPresence(actor.id, 'OFFLINE'), OFFLINE_GRACE_MS));
      } else connections.set(actor.id, n);
    });
  });
  void getSetting('idle_after_minutes'); // warm cache; clients read it via /api/settings/public
  wireBus();
  logger.info('Socket.IO ready');
  return io;
}

function toRooms(teamId: string | null, assigneeId: string | null) {
  const rooms = ['admin'];
  if (teamId) rooms.push(`team:${teamId}`);
  if (assigneeId) rooms.push(`user:${assigneeId}`);
  return rooms;
}
function emitPresenceChanged(p: { userId: string; teamId: string | null; status: string }) {
  if (!io) return;
  // Presence has its own RBAC scope. Do not broadcast it through the conversation
  // rooms, whose membership is based on conversation.read permissions.
  const recipients = new Set<string>();
  for (const socket of io.sockets.sockets.values()) {
    const actor = (socket.data as any).actor;
    if (!actor) continue;
    if (actor.permissions.has('presence.read.all') ||
        (p.teamId !== null && actor.teamId === p.teamId && actor.permissions.has('presence.read.team'))) {
      recipients.add(actor.id);
    }
  }
  if (recipients.size) io.to([...recipients].map((id) => `user:${id}`))
    .emit('presence.changed', { userId: p.userId, status: p.status });
}
function wireBus() {
  bus.on('message.created', (p) => io?.to(toRooms(p.teamId, p.assigneeId)).emit('message.created', { conversationId: p.conversationId, messageId: p.messageId, direction: p.direction }));
  bus.on('message.status', (p) => io?.to(toRooms(p.teamId, p.assigneeId)).emit('message.status', { conversationId: p.conversationId, messageId: p.messageId, status: p.status }));
  bus.on('conversation.updated', (p) => io?.to(toRooms(p.teamId, p.assigneeId)).emit('conversation.updated', { conversationId: p.conversationId }));
  bus.on('conversation.assigned', (p) => {
    const rooms = toRooms(p.teamId, p.toUserId);
    if (p.fromUserId) rooms.push(`user:${p.fromUserId}`);
    io?.to(rooms).emit('conversation.assigned', { conversationId: p.conversationId, toUserId: p.toUserId });
  });
  bus.on('help.requested', (p) => io?.to(toRooms(p.teamId, p.leaderId)).emit('help.requested', { conversationId: p.conversationId }));
  bus.on('notification.created', (p) => io?.to(`user:${p.userId}`).emit('notification.created', { id: p.notificationId }));
  bus.on('presence.changed', emitPresenceChanged);
}
export function disconnectUserSockets(userId: string) { io?.in(`user:${userId}`).disconnectSockets(true); }
/** Drop cached socket authorization after a role's permissions change. */
export function disconnectRoleSockets(roleId: string) {
  const userIds = new Set<string>();
  for (const socket of io?.sockets.sockets.values() ?? []) {
    const actor = (socket.data as any).actor;
    if (actor?.roleId === roleId) userIds.add(actor.id);
  }
  for (const userId of userIds) disconnectUserSockets(userId);
}
export const getIo = () => io;
