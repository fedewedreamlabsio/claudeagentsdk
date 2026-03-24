import { Blob } from 'buffer';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../api/client.js', () => ({
  api: {
    downloadWorkspaceSnapshot: vi.fn(),
  },
}));

import { api } from '../../api/client.js';
import TopBar from './TopBar.jsx';

describe('TopBar', () => {
  const createObjectURL = vi.fn(() => 'blob:workspace');
  const revokeObjectURL = vi.fn();
  const anchorClick = vi.fn();

  beforeEach(() => {
    api.downloadWorkspaceSnapshot.mockReset();
    api.downloadWorkspaceSnapshot.mockResolvedValue({
      data: new Blob(['zip']),
      headers: {
        'content-disposition': 'attachment; filename="nagano.zip"',
      },
    });

    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    anchorClick.mockClear();

    window.URL.createObjectURL = createObjectURL;
    window.URL.revokeObjectURL = revokeObjectURL;
    HTMLAnchorElement.prototype.click = anchorClick;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('downloads the current workspace snapshot from the top bar', async () => {
    render(
      <TopBar
        connectionStatus="connected"
        totalCostUsd={0}
        onLogout={() => {}}
        workspaceId="workspace-123"
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Export ZIP' }));

    await waitFor(() => {
      expect(api.downloadWorkspaceSnapshot).toHaveBeenCalledWith('workspace-123', {
        includeHidden: true,
      });
    });

    expect(createObjectURL).toHaveBeenCalled();
    expect(anchorClick).toHaveBeenCalled();
    expect(await screen.findByText('ZIP ready')).toBeInTheDocument();
  });

  it('disables export when no workspace is selected', () => {
    render(
      <TopBar
        connectionStatus="idle"
        totalCostUsd={0}
        onLogout={() => {}}
      />
    );

    expect(screen.getByRole('button', { name: 'Export ZIP' })).toBeDisabled();
  });
});
