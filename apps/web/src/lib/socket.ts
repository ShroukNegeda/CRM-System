import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { getAccessToken } from './api';

let socket: Socket | null = null;
/** Connects once logged in; every server event just invalidates the affected queries (clients re-fetch scoped, masked data). */
export function useRealtime(enabled: boolean, idleMinutes = 10) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    socket = io('/', { auth: (cb) => cb({ token: getAccessToken() }), transports: ['websocket', 'polling'] });
    const inv = (...keys: string[]) => () => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    socket.on('message.created', inv('conversations', 'messages'));
    socket.on('message.status', inv('messages'));
    socket.on('conversation.updated', inv('conversations', 'notes'));
    socket.on('conversation.assigned', inv('conversations'));
    socket.on('help.requested', inv('conversations', 'help'));
    socket.on('notification.created', inv('notifications'));
    socket.on('presence.changed', inv('presence'));
    // idle detection → server marks the user IDLE, back to ONLINE on activity
    let timer: ReturnType<typeof setTimeout>; let idle = false;
    const reset = () => { if (idle) { idle = false; socket?.emit('presence:active'); } clearTimeout(timer); timer = setTimeout(() => { idle = true; socket?.emit('presence:idle'); }, idleMinutes * 60_000); };
    ['mousemove', 'keydown', 'click', 'touchstart'].forEach((e) => window.addEventListener(e, reset)); reset();
    return () => { clearTimeout(timer); ['mousemove', 'keydown', 'click', 'touchstart'].forEach((e) => window.removeEventListener(e, reset)); socket?.disconnect(); socket = null; };
  }, [enabled, qc, idleMinutes]);
}
