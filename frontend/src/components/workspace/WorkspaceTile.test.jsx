import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useWorkspaceSessionMock = vi.fn(() => ({
  messages: [],
  hasMoreMessages: false,
  isHistoryLoading: false,
  connectionStatus: 'ready',
  isProcessing: false,
  totalCostUsd: 0,
  sendMessage: vi.fn(),
  loadOlderMessages: vi.fn(),
  reconnect: vi.fn(),
  runnerStatus: null,
  slashCommands: [],
}));

vi.mock('../../api/client.js', () => ({
  api: {
    getWorkspace: vi.fn().mockResolvedValue({
      data: {
        name: 'Workspace 1',
        description: 'Test workspace',
      },
    }),
    listSessions: vi.fn().mockResolvedValue({ data: [] }),
    getWorkspaceApiKey: vi.fn().mockResolvedValue({
      data: { provider: 'anthropic', last_four: '1234' },
    }),
  },
}));

vi.mock('../../hooks/useWorkspaceSession.js', () => ({
  useWorkspaceSession: (...args) => useWorkspaceSessionMock(...args),
}));

vi.mock('./ChatPanel.jsx', () => ({
  default: () => <div data-testid="chat-panel" />,
}));

vi.mock('./Composer.jsx', () => ({
  default: ({ disabled }) => <button type="button" data-testid="composer" disabled={disabled}>Compose</button>,
}));

vi.mock('./WorkspaceFilesPanel.jsx', () => ({
  default: () => <div data-testid="files-panel" />,
}));

import { api } from '../../api/client.js';
import WorkspaceTile from './WorkspaceTile.jsx';

const renderWithClient = (ui) => {
  const queryClient = new QueryClient();
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
};

describe('WorkspaceTile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses per-workspace API key state when building session options', async () => {
    renderWithClient(
      <WorkspaceTile
        workspaceId="workspace-1"
        isFocused
        onFocus={() => {}}
        onMetricsChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(api.getWorkspaceApiKey).toHaveBeenCalledWith('workspace-1');
    });

    await waitFor(() => {
      const matched = useWorkspaceSessionMock.mock.calls.some(([options]) => (
        options?.workspaceId === 'workspace-1'
        && options?.requireUserApiKey === true
        && options?.userHasKey === true
        && options?.userKeyStatusReady === true
      ));
      expect(matched).toBe(true);
    });
  });

  it('keeps composer enabled when disconnected and not processing so users can retry', async () => {
    useWorkspaceSessionMock.mockReturnValue({
      messages: [],
      hasMoreMessages: false,
      isHistoryLoading: false,
      connectionStatus: 'disconnected',
      isProcessing: false,
      totalCostUsd: 0,
      sendMessage: vi.fn(),
      loadOlderMessages: vi.fn(),
      reconnect: vi.fn(),
      runnerStatus: null,
      slashCommands: [],
    });

    const { getByTestId } = renderWithClient(
      <WorkspaceTile
        workspaceId="workspace-1"
        isFocused
        onFocus={() => {}}
        onMetricsChange={() => {}}
      />,
    );

    await waitFor(() => {
      expect(getByTestId('composer')).not.toBeDisabled();
    });
  });
});
