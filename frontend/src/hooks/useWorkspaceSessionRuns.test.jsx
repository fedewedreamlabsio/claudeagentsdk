import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  getSessionDetail: vi.fn(),
  getRun: vi.fn(),
  createRun: vi.fn(),
}));

vi.mock('../api/client.js', () => ({
  api: {
    getSessionDetail: apiMocks.getSessionDetail,
    getRun: apiMocks.getRun,
    createRun: apiMocks.createRun,
  },
}));

vi.mock('@clerk/clerk-react', () => ({
  useAuth: () => ({
    getToken: vi.fn().mockResolvedValue('token'),
    isSignedIn: true,
  }),
}));

import useWorkspaceSessionStore from '../store/useWorkspaceSessionStore.js';
import { useWorkspaceSession as useWorkspaceSessionRuns } from './useWorkspaceSessionRuns.js';

const buildMessages = (count) =>
  Array.from({ length: count }, (_, index) => ({
    id: `msg-${index}`,
    role: 'assistant',
    content: `message ${index}`,
    created_at: new Date().toISOString(),
  }));

describe('useWorkspaceSessionRuns', () => {
  let latest;
  const originalFetch = global.fetch;

  beforeEach(() => {
    apiMocks.getSessionDetail.mockImplementation((_sessionId, params) =>
      Promise.resolve({
        data: {
          id: _sessionId,
          messages: buildMessages(params?.message_limit || 0),
          tool_events: [],
          total_cost_usd: 0,
        },
      }),
    );
    apiMocks.getRun.mockResolvedValue({ data: { status: 'completed' } });
    apiMocks.createRun.mockRejectedValue(new Error('createRun blocked in test'));
    act(() => {
      useWorkspaceSessionStore.getState().reset();
    });
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('workspace-active-runs');
    }
  });

  afterEach(() => {
    apiMocks.getSessionDetail.mockClear();
    apiMocks.getRun.mockClear();
    apiMocks.createRun.mockClear();
    global.fetch = originalFetch;
    latest = null;
  });

  it('requests session detail with limits and loads more on demand', async () => {
    const Probe = ({ workspaceId, sessionId }) => {
      latest = useWorkspaceSessionRuns({
        workspaceId,
        sessionId,
        messageLimit: 30,
        messageLimitStep: 30,
      });
      return null;
    };

    await act(async () => {
      render(<Probe workspaceId="workspace-1" sessionId="session-1" />);
    });

    await waitFor(() => {
      expect(apiMocks.getSessionDetail).toHaveBeenCalledWith('session-1', {
        message_limit: 30,
        tool_limit: 20,
      });
    });

    await waitFor(() => {
      expect(latest?.hasMoreMessages).toBe(true);
    });

    act(() => {
      latest.loadOlderMessages();
    });

    await waitFor(() => {
      expect(apiMocks.getSessionDetail).toHaveBeenLastCalledWith('session-1', {
        message_limit: 60,
        tool_limit: 20,
      });
    });
  });

});
