import { Blob } from 'buffer';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({
  api: {
    listWorkspaceFiles: vi.fn().mockResolvedValue({
      data: [
        {
          id: 'file-1',
          filename: 'notes.txt',
          original_filename: 'notes.txt',
          file_size: 12,
          mime_type: 'text/plain',
          uploaded_at: new Date().toISOString(),
        },
      ],
    }),
    getWorkspaceFileContent: vi.fn().mockResolvedValue({ data: 'Hello file' }),
    downloadWorkspaceFile: vi.fn().mockResolvedValue({ data: new Blob(['hi']) }),
  },
}));

import { api } from '../../api/client.js';
import WorkspaceFilesPanel from './WorkspaceFilesPanel.jsx';

describe('WorkspaceFilesPanel', () => {
  it('loads files and previews content', async () => {
    render(<WorkspaceFilesPanel workspaceId="workspace-1" />);

    const fileButton = await screen.findByText('notes.txt');
    fireEvent.click(fileButton);

    await waitFor(() => {
      expect(api.getWorkspaceFileContent).toHaveBeenCalledWith('workspace-1', 'file-1');
    });

    expect(await screen.findByText('Hello file')).toBeInTheDocument();
  });

  it('shows error when file preview fails', async () => {
    api.getWorkspaceFileContent.mockRejectedValueOnce({
      response: { data: { detail: 'Failed to load file content' } },
    });

    render(<WorkspaceFilesPanel workspaceId="workspace-1" />);

    const fileButton = await screen.findByText('notes.txt');
    fireEvent.click(fileButton);

    expect(await screen.findByText('Failed to load file content')).toBeInTheDocument();
  });
});
