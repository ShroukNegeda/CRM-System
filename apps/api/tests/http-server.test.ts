import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/realtime/socket.js', () => ({ initSocket: vi.fn() }));

import { createHttpServer } from '../src/http-server.js';

const servers: ReturnType<typeof createHttpServer>[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))));
});

async function starts(server: ReturnType<typeof createHttpServer>) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  servers.push(server);
  expect(server.listening).toBe(true);
}

describe('HTTP server with optional Socket.IO', () => {
  it('starts normally and initializes Socket.IO when enabled', async () => {
    const initializeSocket = vi.fn();
    const server = createHttpServer(express(), true, initializeSocket);
    await starts(server);
    expect(initializeSocket).toHaveBeenCalledWith(server);
  });

  it('starts normally without initializing Socket.IO when disabled', async () => {
    const initializeSocket = vi.fn();
    const server = createHttpServer(express(), false, initializeSocket);
    await starts(server);
    expect(initializeSocket).not.toHaveBeenCalled();
  });
});
