import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({
  api: {
    listPlugins: vi.fn().mockResolvedValue({ data: [
      { plugin_name: 'demo-plugin', manifest: { name: 'demo-plugin', version: '0.1.0', description: 'Demo plugin' } },
    ] }),
    uploadPlugin: vi.fn().mockResolvedValue({ data: {} }),
    deletePlugin: vi.fn().mockResolvedValue({}),
  },
}));

import WorkspacePluginsPanel from './WorkspacePluginsPanel.jsx';
import { api } from '../../api/client.js';

describe('WorkspacePluginsPanel', () => {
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

  it('renders installed plugins', async () => {
    renderWithClient(<WorkspacePluginsPanel workspaceId="workspace-1" />);

    await waitFor(() => {
      expect(api.listPlugins).toHaveBeenCalled();
    });

    expect(await screen.findByText('demo-plugin')).toBeInTheDocument();
    expect(screen.getByText(/Demo plugin/i)).toBeInTheDocument();
  });
});
