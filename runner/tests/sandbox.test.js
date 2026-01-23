import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extendSandboxTimeout } from '../lib/sandbox.js';

test('extendSandboxTimeout returns false when extension is invalid', async () => {
  const sandbox = { extendTimeout: async () => {} };
  assert.equal(await extendSandboxTimeout(sandbox, 0), false);
  assert.equal(await extendSandboxTimeout(sandbox, -5), false);
});

test('extendSandboxTimeout returns false when sandbox has no extendTimeout', async () => {
  assert.equal(await extendSandboxTimeout({}, 5000), false);
});

test('extendSandboxTimeout calls extendTimeout and returns true', async () => {
  let calledWith = null;
  const sandbox = {
    extendTimeout: async (value) => {
      calledWith = value;
    },
  };
  const result = await extendSandboxTimeout(sandbox, 15000);
  assert.equal(result, true);
  assert.equal(calledWith, 15000);
});

test('extendSandboxTimeout handles failures', async () => {
  const sandbox = {
    extendTimeout: async () => {
      throw new Error('boom');
    },
  };
  const result = await extendSandboxTimeout(sandbox, 12000);
  assert.equal(result, false);
});
