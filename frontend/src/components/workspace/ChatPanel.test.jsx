import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import ChatPanel from './ChatPanel.jsx';

const baseMessage = {
  id: 'msg-1',
  role: 'assistant',
  content: 'Hello there',
  createdAt: new Date().toISOString(),
  streaming: false,
};

describe('ChatPanel', () => {
  it('renders load older button and triggers callback', () => {
    const onLoadOlder = vi.fn();

    render(
      <ChatPanel
        messages={[baseMessage]}
        isProcessing={false}
        connectionStatus="connected"
        onReconnect={() => {}}
        onLoadOlder={onLoadOlder}
        hasMoreMessages
      />,
    );

    const button = screen.getByRole('button', { name: /load older/i });
    fireEvent.click(button);
    expect(onLoadOlder).toHaveBeenCalledTimes(1);
  });

  it('disables load older button while history is loading', () => {
    render(
      <ChatPanel
        messages={[baseMessage]}
        isProcessing={false}
        connectionStatus="connected"
        onReconnect={() => {}}
        onLoadOlder={() => {}}
        hasMoreMessages
        isHistoryLoading
      />,
    );

    const button = screen.getByRole('button', { name: /loading/i });
    expect(button).toBeDisabled();
  });

  it('shows runner status in the working placeholder', () => {
    render(
      <ChatPanel
        messages={[{ ...baseMessage, role: 'user' }]}
        isProcessing
        connectionStatus="connected"
        onReconnect={() => {}}
        runnerStatus="Hydrating sandbox"
      />,
    );

    expect(screen.getByText(/Claude is working/i)).toBeInTheDocument();
    expect(screen.getByText(/Hydrating sandbox/i)).toBeInTheDocument();
  });
});
