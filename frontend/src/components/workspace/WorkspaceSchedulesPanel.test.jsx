import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({
  api: {
    listSchedules: vi.fn().mockResolvedValue({ data: [] }),
    createSchedule: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

import WorkspaceSchedulesPanel from './WorkspaceSchedulesPanel.jsx';
import { api } from '../../api/client.js';

describe('WorkspaceSchedulesPanel', () => {
  let queryClient;

  beforeEach(() => {
    queryClient = new QueryClient();
  });

  const renderWithClient = (ui) =>
    render(
      <QueryClientProvider client={queryClient}>
        {ui}
      </QueryClientProvider>,
    );

  it('creates a schedule with delivery settings', async () => {
    renderWithClient(
      <WorkspaceSchedulesPanel workspaceId="workspace-1" currentSessionId="session-123" />,
    );

    expect(await screen.findByText(/automations/i)).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/morning research/i), {
      target: { value: 'Daily research' },
    });
    fireEvent.change(screen.getByPlaceholderText(/0 9 \* \* \*/i), {
      target: { value: '0 8 * * *' },
    });
    fireEvent.change(screen.getByPlaceholderText(/UTC/i), {
      target: { value: 'America/New_York' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Summarize news/i), {
      target: { value: 'Find 5 tweet ideas.' },
    });
    fireEvent.change(screen.getByPlaceholderText(/reports\/twitter/i), {
      target: { value: 'reports/daily.md' },
    });

    fireEvent.change(screen.getByDisplayValue(/Inbox/i), {
      target: { value: 'session' },
    });

    fireEvent.click(screen.getByRole('button', { name: /create schedule/i }));

    await waitFor(() => {
      expect(api.createSchedule).toHaveBeenCalledWith('workspace-1', {
        name: 'Daily research',
        cron: '0 8 * * *',
        timezone: 'America/New_York',
        prompt_template: 'Find 5 tweet ideas.',
        enabled: true,
        workspace_session_id: 'session-123',
        metadata: { output_file: 'reports/daily.md' },
      });
    });
  });
});
