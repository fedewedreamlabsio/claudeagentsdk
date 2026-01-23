import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SANDBOX_TIMEOUT_MS, parseDurationMs } from '../lib/timeout.js';

test('parseDurationMs handles combined units', () => {
  const expected = 3 * 60 * 60 * 1000 + 5 * 60 * 1000;
  assert.equal(parseDurationMs('3h5m'), expected);
});

test('parseDurationMs handles spaced units', () => {
  const expected = 2 * 60 * 60 * 1000 + 30 * 60 * 1000;
  assert.equal(parseDurationMs('2h 30m'), expected);
});

test('parseDurationMs handles numeric strings and numbers', () => {
  assert.equal(parseDurationMs('120000'), 120000);
  assert.equal(parseDurationMs(45000), 45000);
});

test('parseDurationMs falls back on invalid values', () => {
  assert.equal(parseDurationMs(''), DEFAULT_SANDBOX_TIMEOUT_MS);
  assert.equal(parseDurationMs('nope'), DEFAULT_SANDBOX_TIMEOUT_MS);
});
