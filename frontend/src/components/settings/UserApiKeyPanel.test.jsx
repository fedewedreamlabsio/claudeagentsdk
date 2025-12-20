import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../api/client.js', () => ({
  api: {
    getUserApiKey: vi.fn().mockResolvedValue({ data: null }),
    saveUserApiKey: vi.fn().mockResolvedValue({ data: { provider: 'anthropic', last_four: '1234' } }),
    deleteUserApiKey: vi.fn().mockResolvedValue({}),
  },
}));

import UserApiKeyPanel from './UserApiKeyPanel.jsx';
import { api } from '../../api/client.js';

const renderWithClient = (ui) => {
  const queryClient = new QueryClient();
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
};

describe('UserApiKeyPanel', () => {
  it('saves a key via API', async () => {
    renderWithClient(<UserApiKeyPanel />);

    await screen.findByText(/workspace chats cannot start/i);

    const textarea = screen.getByPlaceholderText(/sk-ant/i);
    fireEvent.change(textarea, { target: { value: 'sk-ant-abcdef' } });
    fireEvent.click(screen.getByRole('button', { name: /Save key/i }));

    await waitFor(() => {
      expect(api.saveUserApiKey).toHaveBeenCalledWith({ provider: 'anthropic', api_key: 'sk-ant-abcdef' });
    });
  });
});
