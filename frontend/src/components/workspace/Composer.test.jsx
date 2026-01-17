import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import Composer from './Composer.jsx';

describe('Composer', () => {
  it('shows slash command suggestions and applies selection', () => {
    const onSend = vi.fn().mockReturnValue(true);
    render(<Composer onSend={onSend} slashCommands={['/help', '/deploy', '/debug']} />);

    const textarea = screen.getByPlaceholderText(/ask claude/i);
    fireEvent.change(textarea, { target: { value: '/de' } });

    expect(screen.getByText('Slash commands')).toBeInTheDocument();
    expect(screen.getByText('/deploy')).toBeInTheDocument();
    expect(screen.getByText('/debug')).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: 'Tab' });
    expect(textarea.value).toBe('/deploy ');
  });

  it('normalizes slash commands and matches from trimmed input', () => {
    const onSend = vi.fn().mockReturnValue(true);
    render(
      <Composer
        onSend={onSend}
        slashCommands={[{ command: 'plugin:sync' }, 'deploy']}
      />,
    );

    const textarea = screen.getByPlaceholderText(/ask claude/i);
    fireEvent.change(textarea, { target: { value: '   /pl' } });

    expect(screen.getByText('/plugin:sync')).toBeInTheDocument();
  });
});
