import http from 'node:http';
import type { Express } from 'express';
import { initSocket } from './realtime/socket.js';

/** Build the HTTP server and attach Socket.IO only when explicitly enabled. */
export function createHttpServer(
  app: Express,
  socketEnabled: boolean,
  initializeSocket = initSocket,
) {
  const server = http.createServer(app);
  if (socketEnabled) initializeSocket(server);
  return server;
}
