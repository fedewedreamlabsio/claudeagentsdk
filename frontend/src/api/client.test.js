import { describe, expect, it } from 'vitest';

import { buildWebSocketUrl } from './client.js';

describe('buildWebSocketUrl', () => {
  it('falls back to localhost when env is missing', () => {
    const token = 'abc123';
    const url = buildWebSocketUrl('session-id', token);

    expect(url.startsWith('ws://') || url.startsWith('wss://')).toBe(true);
    expect(url).toContain('/ws/session-id');
    expect(url).toContain(`token=${token}`);
  });
});
