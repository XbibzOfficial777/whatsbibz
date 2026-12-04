// Offline only: demonstrate why status 408 alone does not identify a cause.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DisconnectReason } from '../lib/Types/index.js';
import { getCodeFromWSError, promiseTimeout } from '../lib/Utils/generics.js';

test('408 is shared by lost connections, timeouts, and multiple WebSocket errors', () => {
  assert.equal(DisconnectReason.connectionLost, 408);
  assert.equal(DisconnectReason.timedOut, 408);
  assert.equal(getCodeFromWSError({ code: 'ECONNRESET' }), 408);
  assert.equal(getCodeFromWSError({ code: 'ENOTFOUND' }), 408);
  assert.equal(getCodeFromWSError({ message: 'synthetic request timed out' }), 408);
  assert.equal(getCodeFromWSError({ message: 'unclassified synthetic error' }), 500);
});

test('a synthetic local promise timeout also maps to 408 without any network', async () => {
  const error = await promiseTimeout(5, () => {}).catch((value) => value);
  assert.equal(error?.output?.statusCode, 408);
});
