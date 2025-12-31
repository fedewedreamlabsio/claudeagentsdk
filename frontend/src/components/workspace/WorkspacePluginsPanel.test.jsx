import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({
  api: {
    listPlugins: vi.fn().mockResolvedValue({ data: [
      { plugin_name: 'demo-plugin', manifest: { name: 'demo-plugin', version: '0.1.0', description: 'Demo plugin' } },
    ] }),
    uploadPlugin: vi.fn().mockResolvedValue({ data: {} }),
    deletePlugin: vi.fn().mockResolvedValue({}),
    getMcpConfig: vi.fn().mockResolvedValue({ data: { entries: { 'n8n-mcp': { url: 'https://api.example' } }, exists: true } }),
    upsertMcpConfig: vi.fn().mockResolvedValue({ data: {} }),
    listMcpSecrets: vi.fn().mockResolvedValue({ data: [] }),
    upsertMcpSecret: vi.fn().mockResolvedValue({ data: {} }),
    deleteMcpSecret: vi.fn().mockResolvedValue({}),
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
    expect(await screen.findByText('MCP Servers')).toBeInTheDocument();
    expect(screen.getByText('https://api.example')).toBeInTheDocument();
  });

  it('submits MCP snippet', async () => {
    renderWithClient(<WorkspacePluginsPanel workspaceId="workspace-1" />);

    const textarea = await screen.findByPlaceholderText(/server-name/i);
    fireEvent.change(textarea, { target: { value: '{"demo-mcp": { "url": "https://demo" }}' } });
    const submitButton = screen.getByRole('button', { name: /Save MCP/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(api.upsertMcpConfig).toHaveBeenCalledWith('workspace-1', {
        entries: { 'demo-mcp': { url: 'https://demo' } },
        mode: 'merge',
      });
    });
  });
});
