import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({
  api: {
    getWorkspaceApiKey: vi.fn().mockResolvedValue({ data: null }),
    saveWorkspaceApiKey: vi.fn().mockResolvedValue({ data: { provider: 'anthropic', last_four: '1234' } }),
    deleteWorkspaceApiKey: vi.fn().mockResolvedValue({}),
  },
}));

import WorkspaceApiKeyPanel from './UserApiKeyPanel.jsx';
import { api } from '../../api/client.js';

const renderWithClient = (ui) => {
  const queryClient = new QueryClient();
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
};

describe('WorkspaceApiKeyPanel', () => {
  it('saves a key via API', async () => {
    renderWithClient(<WorkspaceApiKeyPanel workspaceId="workspace-1" />);

    await screen.findByText(/no key saved/i);

    const textarea = screen.getByPlaceholderText(/sk-ant/i);
    fireEvent.change(textarea, { target: { value: 'sk-ant-abcdef' } });
    fireEvent.click(screen.getByRole('button', { name: /Save key/i }));

    await waitFor(() => {
      expect(api.saveWorkspaceApiKey).toHaveBeenCalledWith('workspace-1', { provider: 'anthropic', api_key: 'sk-ant-abcdef' });
    });
  });
});
