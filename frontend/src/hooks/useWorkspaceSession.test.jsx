import { act, render } from '@testing-library/react';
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
  buildWebSocketUrl: vi.fn((sessionId, token) => `ws://localhost/ws/${sessionId}?token=${token}`),
}));

vi.mock('../api/client.js', () => ({
  api: {
    getSessionDetail: apiMocks.getSessionDetail,
  },
  buildWebSocketUrl: apiMocks.buildWebSocketUrl,
}));

import { useWorkspaceSession } from './useWorkspaceSession.js';
import useAuthStore from '../store/useAuthStore.js';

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
    useAuthStore.setState({ token: 'test-token', user: null, hydrated: true });
    apiMocks.getSessionDetail.mockClear();
  });

  afterEach(() => {
    global.WebSocket = originalWebSocket;
    useAuthStore.getState().logout();
  });

  it('establishes websocket and sends messages', async () => {
    let latest;

    const Probe = ({ sessionId }) => {
      const value = useWorkspaceSession(sessionId);
      latest = value;
      return null;
    };

    await act(async () => {
      render(<Probe sessionId="session-1" />);
    });

    await act(async () => {
      const result = apiMocks.getSessionDetail.mock.results.at(-1)?.value;
      if (result) {
        await result;
      }
    });

    const socket = MockWebSocket.instances[0];
    expect(socket).toBeDefined();
    expect(socket.url).toContain('session-1');

    act(() => {
      socket.simulateOpen();
    });

    await act(async () => {
      socket.simulateMessage({ type: 'ready', session_id: 'session-1' });
    });

    act(() => {
      const ok = latest.sendMessage('Hello world');
      expect(ok).toBe(true);
    });

    expect(apiMocks.getSessionDetail).toHaveBeenCalledWith('session-1');
    expect(socket.sent.pop()).toContain('Hello world');
  });
});
