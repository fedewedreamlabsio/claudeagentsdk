import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({
  api: {
    listPlugins: vi.fn().mockResolvedValue({
      data: {
        plugins: [{ name: 'demo-plugin', version: '0.1.0', description: 'Demo plugin', enabled: true }],
      },
    }),
    listMarketplaces: vi.fn().mockResolvedValue({
      data: { marketplaces: [{ name: 'demo-marketplace', source: 'https://example.com/marketplace.json' }] },
    }),
    installPlugin: vi.fn().mockResolvedValue({ data: { success: true, output: 'Installed' } }),
    uninstallPlugin: vi.fn().mockResolvedValue({ data: { success: true, output: 'Uninstalled' } }),
    enablePlugin: vi.fn().mockResolvedValue({ data: { success: true, output: 'Enabled' } }),
    disablePlugin: vi.fn().mockResolvedValue({ data: { success: true, output: 'Disabled' } }),
    addMarketplace: vi.fn().mockResolvedValue({ data: { success: true, output: 'Added' } }),
    removeMarketplace: vi.fn().mockResolvedValue({ data: { success: true, output: 'Removed' } }),
    updateMarketplaces: vi.fn().mockResolvedValue({ data: { success: true, output: 'Updated' } }),
    getMcpConfig: vi.fn().mockResolvedValue({ data: { entries: { 'n8n-mcp': { url: 'https://api.example' } }, exists: true } }),
    upsertMcpConfig: vi.fn().mockResolvedValue({ data: {} }),
    listMcpSecrets: vi.fn().mockResolvedValue({ data: [
      { id: 'secret-1', name: 'tavily-api-key', placeholder: '${secret:tavily-api-key}', last_four: '1234' },
    ] }),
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
    expect(screen.getByText(/Enabled/i)).toBeInTheDocument();
    expect(screen.getByText('demo-marketplace')).toBeInTheDocument();
    expect(await screen.findByText('MCP Servers')).toBeInTheDocument();
    expect(screen.getByText('https://api.example')).toBeInTheDocument();
  });

  it('submits MCP server form', async () => {
    renderWithClient(<WorkspacePluginsPanel workspaceId="workspace-1" />);

    const nameInput = await screen.findByLabelText(/server name/i);
    const urlInput = screen.getByLabelText(/server url/i);
    const secretInput = screen.getByLabelText(/secret name/i);
    fireEvent.change(nameInput, { target: { value: 'Tavily Search' } });
    fireEvent.change(urlInput, { target: { value: 'https://mcp.tavily.com/mcp/?tavilyApiKey=<your-api-key>' } });
    fireEvent.change(secretInput, { target: { value: 'tavily-api-key' } });

    const submitButton = screen.getByRole('button', { name: /save mcp server/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(api.upsertMcpConfig).toHaveBeenCalledWith('workspace-1', {
        entries: {
          'tavily-search': {
            url: 'https://mcp.tavily.com/mcp/?tavilyApiKey=${secret:tavily-api-key}',
          },
        },
        mode: 'merge',
      });
    });
  });

  it('uses X-API-KEY header for Composio URLs', async () => {
    renderWithClient(<WorkspacePluginsPanel workspaceId="workspace-1" />);

    const nameInput = await screen.findByLabelText(/server name/i);
    const urlInput = screen.getByLabelText(/server url/i);
    const secretInput = screen.getByLabelText(/secret name/i);
    fireEvent.change(nameInput, { target: { value: 'Composio' } });
    fireEvent.change(urlInput, {
      target: {
        value: 'https://backend.composio.dev/v3/mcp/demo/mcp?user_id=user-123',
      },
    });
    fireEvent.change(secretInput, { target: { value: 'composio-api-key' } });

    const submitButton = screen.getByRole('button', { name: /save mcp server/i });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(api.upsertMcpConfig).toHaveBeenCalledWith('workspace-1', {
        entries: {
          composio: {
            url: 'https://backend.composio.dev/v3/mcp/demo/mcp?user_id=user-123',
            headers: { 'X-API-KEY': '${secret:composio-api-key}' },
          },
        },
        mode: 'merge',
      });
    });
  });
});
