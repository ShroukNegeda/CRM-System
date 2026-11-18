import { prisma } from '../../common/prisma.js';
import { bus } from '../../common/events.js';

export type PresenceStatus = 'ONLINE' | 'BUSY' | 'IDLE' | 'OFFLINE';

/** Single entry point for presence changes: updates the user, the PresenceLog timeline, and notifies listeners. */
export async function setPresence(userId: string, status: PresenceStatus) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { presence: true, teamId: true } });
  if (!user || user.presence === status) return;
  const now = new Date();
  await prisma.$transaction([
    prisma.presenceLog.updateMany({ where: { userId, endedAt: null }, data: { endedAt: now } }),
    prisma.presenceLog.create({ data: { userId, status, startedAt: now } }),
    prisma.user.update({ where: { id: userId }, data: { presence: status, lastSeenAt: now } }),
  ]);
  bus.emit('presence.changed', { userId, teamId: user.teamId, status });
}
