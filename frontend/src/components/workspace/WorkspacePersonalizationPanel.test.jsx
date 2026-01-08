import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({
  api: {
    getWorkspaceSettings: vi.fn().mockResolvedValue({
      data: {
        system_prompt_mode: 'default',
        system_prompt_append: null,
        system_prompt_custom: null,
        model: null,
        thinking_budget: null,
      },
    }),
    updateWorkspaceSettings: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

import WorkspacePersonalizationPanel from './WorkspacePersonalizationPanel.jsx';
import { api } from '../../api/client.js';

describe('WorkspacePersonalizationPanel', () => {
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

  it('saves appended system prompt instructions', async () => {
    renderWithClient(<WorkspacePersonalizationPanel workspaceId="workspace-1" />);

    expect(await screen.findByText(/personalize/i)).toBeInTheDocument();
    await waitFor(() => {
      expect(api.getWorkspaceSettings).toHaveBeenCalled();
    });

    const appendMode = screen.getByLabelText(/append instructions/i);
    fireEvent.click(appendMode);

    const appendTextarea = screen.getByPlaceholderText(/workspace-specific guidance/i);
    fireEvent.change(appendTextarea, { target: { value: 'Use bullet points.' } });

    const saveButton = screen.getByRole('button', { name: /save settings/i });
    await waitFor(() => {
      expect(saveButton).toBeEnabled();
    });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(api.updateWorkspaceSettings).toHaveBeenCalledWith('workspace-1', {
        system_prompt_mode: 'append',
        system_prompt_append: 'Use bullet points.',
        system_prompt_custom: null,
        model: null,
        thinking_budget: null,
      });
    });
  });
});
