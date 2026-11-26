import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRealtime } from './socket';

const { listeners, connect, disconnect, emit, mockIo, refreshSession, getAccessToken } = vi.hoisted(() => {
  const listeners = new Map<string, (...args: any[]) => void>();
  const connect = vi.fn(); const disconnect = vi.fn(); const emit = vi.fn();
  let socket: any;
  socket = { on: vi.fn((event: string, handler: (...args: any[]) => void) => { listeners.set(event, handler); return socket; }), connect, disconnect, emit };
  return { listeners, connect, disconnect, emit, mockIo: vi.fn((..._args: unknown[]) => socket), refreshSession: vi.fn(), getAccessToken: vi.fn(() => 'fresh-access-token') };
});

vi.mock('socket.io-client', () => ({ io: (...args: unknown[]) => mockIo(...args) }));
vi.mock('./api', () => ({ getAccessToken, refreshSession }));

function renderRealtime() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  return renderHook(() => useRealtime(true), { wrapper });
}

describe('realtime authorization refresh', () => {
  beforeEach(() => { listeners.clear(); connect.mockClear(); disconnect.mockClear(); emit.mockClear(); mockIo.mockClear(); refreshSession.mockReset(); getAccessToken.mockClear(); });

  it('refreshes the access token and reconnects after a server authorization disconnect', async () => {
    refreshSession.mockResolvedValue(true);
    const hook = renderRealtime();
    await act(async () => { listeners.get('disconnect')?.('io server disconnect'); });
    await waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
    expect(refreshSession).toHaveBeenCalledTimes(1);
    hook.unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('expires the session instead of reconnecting when refresh is rejected', async () => {
    refreshSession.mockResolvedValue(false);
    const expired = vi.fn(); window.addEventListener('session-expired', expired);
    const hook = renderRealtime();
    await act(async () => { listeners.get('disconnect')?.('io server disconnect'); });
    await waitFor(() => expect(expired).toHaveBeenCalledTimes(1));
    expect(connect).not.toHaveBeenCalled();
    window.removeEventListener('session-expired', expired);
    hook.unmount();
  });

  it('does not treat a normal client disconnect as a permission change', async () => {
    refreshSession.mockResolvedValue(true);
    const hook = renderRealtime();
    await act(async () => { listeners.get('disconnect')?.('io client disconnect'); });
    expect(refreshSession).not.toHaveBeenCalled(); expect(connect).not.toHaveBeenCalled();
    hook.unmount();
  });
});
