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
    listMcpSecrets: vi.fn().mockResolvedValue({ data: [
      { id: 'secret-1', name: 'tavily-api-key', placeholder: '${secret:tavily-api-key}', last_four: '1234' },
    ] }),
    upsertMcpSecret: vi.fn().mockResolvedValue({ data: {} }),
    deleteMcpSecret: vi.fn().mockResolvedValue({}),
    listMarketplaceSkills: vi.fn().mockResolvedValue({ data: [
      { id: 'skill-1', plugin_name: 'shared-plugin', display_name: 'shared-plugin', description: 'Shared demo', version: '0.1.0', owner_id: 'user-1' },
    ] }),
    publishMarketplaceSkill: vi.fn().mockResolvedValue({ data: {} }),
    importMarketplaceSkill: vi.fn().mockResolvedValue({ data: {} }),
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
    expect(await screen.findByText('Marketplace')).toBeInTheDocument();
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

  it('imports a marketplace skill and publishes installed skills', async () => {
    renderWithClient(<WorkspacePluginsPanel workspaceId="workspace-1" />);

    const shareButton = await screen.findByRole('button', { name: /share/i });
    fireEvent.click(shareButton);

    await waitFor(() => {
      expect(api.publishMarketplaceSkill).toHaveBeenCalledWith({
        workspaceId: 'workspace-1',
        pluginName: 'demo-plugin',
      });
    });

    const importButton = await screen.findByRole('button', { name: /import/i });
    fireEvent.click(importButton);

    await waitFor(() => {
      expect(api.importMarketplaceSkill).toHaveBeenCalledWith('skill-1', 'workspace-1');
    });
  });
});
