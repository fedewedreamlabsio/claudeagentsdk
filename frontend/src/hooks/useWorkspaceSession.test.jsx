import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  getSessionDetail: vi.fn().mockResolvedValue({
    data: {
      id: 'session-1',
      messages: [],
      tool_events: [],
      total_cost_usd: 0,
    },
  }),
  buildWebSocketUrl: vi.fn((workspaceId, token, sessionId) => {
    const base = `ws://localhost/ws/${workspaceId}?token=${token}`;
    return sessionId ? `${base}&session_id=${sessionId}` : base;
  }),
}));

vi.mock('../api/client.js', () => ({
  api: {
    getSessionDetail: apiMocks.getSessionDetail,
  },
  buildWebSocketUrl: apiMocks.buildWebSocketUrl,
}));

const getTokenMock = vi.fn().mockResolvedValue('test-token');

vi.mock('@clerk/clerk-react', () => ({
  useAuth: () => ({
    getToken: getTokenMock,
    isSignedIn: true,
  }),
}));

import { useWorkspaceSession } from './useWorkspaceSession.js';
import useWorkspaceSessionStore from '../store/useWorkspaceSessionStore.js';

class MockWebSocket {
  static instances = [];
  static OPEN = 1;

  constructor(url) {
    this.url = url;
    this.readyState = MockWebSocket.OPEN;
    this.listeners = {};
    this.sent = [];
    MockWebSocket.instances.push(this);
  }

  addEventListener(type, handler) {
    this.listeners[type] = handler;
  }

  send(payload) {
    this.sent.push(payload);
  }

  close() {
    this.closed = true;
  }

  simulateOpen() {
    this.listeners.open?.();
  }

  simulateMessage(data) {
    this.listeners.message?.({ data: JSON.stringify(data) });
  }
}

describe('useWorkspaceSession', () => {
  let originalWebSocket;

  beforeEach(() => {
    MockWebSocket.instances = [];
    originalWebSocket = global.WebSocket;
    global.WebSocket = MockWebSocket;
    apiMocks.getSessionDetail.mockClear();
    getTokenMock.mockClear();
    act(() => {
      useWorkspaceSessionStore.getState().reset();
    });
  });

  afterEach(() => {
    cleanup();
    global.WebSocket = originalWebSocket;
    act(() => {
      useWorkspaceSessionStore.getState().reset();
    });
  });

  it('establishes websocket and sends messages', async () => {
    let latest;

    const Probe = ({ workspaceId, sessionId }) => {
      const value = useWorkspaceSession({ workspaceId, sessionId });
      latest = value;
      return null;
    };

    await act(async () => {
      render(<Probe workspaceId="workspace-1" sessionId="session-1" />);
    });

    await waitFor(() => {
      expect(getTokenMock).toHaveBeenCalled();
    });

    await act(async () => {
      const result = apiMocks.getSessionDetail.mock.results.at(-1)?.value;
      if (result) {
        await result;
      }
    });

    const socket = MockWebSocket.instances[0];
    expect(socket).toBeDefined();
    expect(socket.url).toContain('/ws/workspace-1');
    expect(socket.url).toContain('session_id=session-1');

    act(() => {
      socket.simulateOpen();
    });

    await act(async () => {
      socket.simulateMessage({ type: 'ready', session_id: 'session-2' });
    });

    await waitFor(() => {
      expect(apiMocks.getSessionDetail).toHaveBeenNthCalledWith(
        2,
        'session-2',
        expect.any(Object),
      );
    });

    act(() => {
      const ok = latest.sendMessage('Hello world');
      expect(ok).toBe(true);
    });

    expect(apiMocks.getSessionDetail).toHaveBeenCalledWith('session-1', expect.any(Object));
    expect(apiMocks.getSessionDetail).toHaveBeenCalledWith('session-2', expect.any(Object));
    expect(socket.sent.pop()).toContain('Hello world');
    expect(useWorkspaceSessionStore.getState().getSessionId('workspace-1')).toBe('session-2');
  });

  it('blocks connection when BYOK is required but missing', async () => {
    let latest;

    const Probe = ({ workspaceId }) => {
      const value = useWorkspaceSession({
        workspaceId,
        requireUserApiKey: true,
        userHasKey: false,
        userKeyStatusReady: true,
      });
      latest = value;
      return null;
    };

    await act(async () => {
      render(<Probe workspaceId="workspace-missing-key" />);
    });

    expect(MockWebSocket.instances).toHaveLength(0);
    expect(latest.connectionStatus).toBe('requires-api-key');
    expect(latest.messages.at(-1)?.content).toContain('Add your Anthropic API key');

    act(() => {
      const ok = latest.sendMessage('Hello');
      expect(ok).toBe(false);
    });
  });
});
