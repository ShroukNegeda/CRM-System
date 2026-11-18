import { EventEmitter } from 'node:events';

/** In-process domain event bus (modular monolith). */
export interface DomainEvents {
  'user.disabled': { userId: string; byUserId: string };
  'message.created': { conversationId: string; messageId: string; teamId: string; assigneeId: string | null; direction: 'INBOUND' | 'OUTBOUND' };
  'message.status': { conversationId: string; messageId: string; teamId: string; assigneeId: string | null; status: string };
  'conversation.updated': { conversationId: string; teamId: string; assigneeId: string | null };
  'conversation.assigned': { conversationId: string; teamId: string; toUserId: string | null; fromUserId: string | null };
  'help.requested': { conversationId: string; teamId: string; leaderId: string | null };
  'notification.created': { userId: string; notificationId: string };
  'presence.changed': { userId: string; teamId: string | null; status: string };
}
class Bus {
  private e = new EventEmitter();
  constructor() { this.e.setMaxListeners(50); }
  on<K extends keyof DomainEvents>(k: K, fn: (p: DomainEvents[K]) => void) { this.e.on(k, fn); }
  emit<K extends keyof DomainEvents>(k: K, p: DomainEvents[K]) { this.e.emit(k, p); }
}
export const bus = new Bus();
