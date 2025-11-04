import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/client.js', () => ({
  api: {
    register: vi.fn().mockResolvedValue({ data: {} }),
    login: vi.fn().mockResolvedValue({ data: { access_token: 'token-123' } }),
    me: vi.fn().mockResolvedValue({ data: { id: '1', email: 'user@example.com' } }),
  },
}));

import AuthPage from './AuthPage.jsx';
import useAuthStore from '../store/useAuthStore.js';

describe('AuthPage', () => {
  beforeEach(() => {
    useAuthStore.setState({ token: null, user: null, hydrated: false });
    window.localStorage.clear();
  });

  it('shows validation error when form submitted empty', async () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText(/Email and password are required/i)).toBeInTheDocument();
  });

  it('performs login flow on submit', async () => {
    render(
      <MemoryRouter>
        <AuthPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: 'user@example.com' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'password123' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    await waitFor(() => {
      expect(useAuthStore.getState().token).toBe('token-123');
      expect(useAuthStore.getState().hydrated).toBe(true);
    });
  });
});
