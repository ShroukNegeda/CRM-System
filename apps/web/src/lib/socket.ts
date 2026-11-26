import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { getAccessToken, refreshSession } from './api';

let socket: Socket | null = null;
/** Connects once logged in; every server event just invalidates the affected queries (clients re-fetch scoped, masked data). */
export function useRealtime(enabled: boolean, idleMinutes = 10) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const activeSocket = io('/', { auth: (cb) => cb({ token: getAccessToken() }), transports: ['websocket', 'polling'] });
    socket = activeSocket;
    let mounted = true;
    activeSocket.on('disconnect', (reason) => {
      // A server disconnect is used when authorization changes. Refresh the access token,
      // then reconnect so the server reloads the actor and assigns only current rooms.
      if (reason !== 'io server disconnect') return;
      void refreshSession().then((refreshed) => {
        if (!mounted) return;
        if (refreshed) activeSocket.connect();
        else window.dispatchEvent(new Event('session-expired'));
      });
    });
    const inv = (...keys: string[]) => () => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    activeSocket.on('message.created', inv('conversations', 'messages'));
    activeSocket.on('message.status', inv('messages'));
    activeSocket.on('conversation.updated', inv('conversations', 'notes'));
    activeSocket.on('conversation.assigned', inv('conversations'));
    activeSocket.on('help.requested', inv('conversations', 'help'));
    activeSocket.on('notification.created', inv('notifications'));
    activeSocket.on('presence.changed', inv('presence'));
    // idle detection → server marks the user IDLE, back to ONLINE on activity
    let timer: ReturnType<typeof setTimeout>; let idle = false;
    const reset = () => { if (idle) { idle = false; activeSocket.emit('presence:active'); } clearTimeout(timer); timer = setTimeout(() => { idle = true; activeSocket.emit('presence:idle'); }, idleMinutes * 60_000); };
    ['mousemove', 'keydown', 'click', 'touchstart'].forEach((e) => window.addEventListener(e, reset)); reset();
    return () => { mounted = false; clearTimeout(timer); ['mousemove', 'keydown', 'click', 'touchstart'].forEach((e) => window.removeEventListener(e, reset)); activeSocket.disconnect(); if (socket === activeSocket) socket = null; };
  }, [enabled, qc, idleMinutes]);
}
