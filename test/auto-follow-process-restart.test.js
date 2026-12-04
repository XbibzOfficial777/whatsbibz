// Offline integration: independent bot processes and a synthetic saved session.
// Only a loopback WebSocket is used; WhatsApp requests are mocked in the child.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const JID = '120363333911663927@newsletter';
const fixture = fileURLToPath(new URL('./fixtures/auto-follow-restart-child.mjs', import.meta.url));

async function startBot({ authDir, wsUrl, role, disabled = false, rejectFollow = false }) {
  const child = spawn(process.execPath, [fixture], {
    env: {
      ...process.env,
      WHATSBIBZ_BANNER: '0',
      WHATSBIBZ_TEST_AUTH_DIR: authDir,
      WHATSBIBZ_TEST_WS_URL: wsUrl,
      WHATSBIBZ_TEST_ROLE: role,
      WHATSBIBZ_TEST_DISABLE_FOLLOW: disabled ? '1' : '0',
      WHATSBIBZ_TEST_REJECT_FOLLOW: rejectFollow ? '1' : '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    signal: AbortSignal.timeout(15_000),
    windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const [code, signal] = await once(child, 'close');
  assert.equal(code, 0, `synthetic child failed (${signal || code}): ${stderr.slice(-2000)}`);
  const line = stdout.split(/\r?\n/).find((entry) => entry.startsWith('RESTART_TEST_RESULT '));
  assert.ok(line, 'synthetic child must return a result');
  return JSON.parse(line.slice('RESTART_TEST_RESULT '.length));
}

test('fresh bot processes recheck follow after restart, recover from failure and respect opt-out', { timeout: 30_000 }, async (t) => {
  const authDir = await mkdtemp(path.join(tmpdir(), 'whatsbibz-follow-process-'));
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  t.after(async () => {
    for (const peer of server.clients) peer.terminate();
    await new Promise((resolve) => server.close(resolve));
    await rm(authDir, { recursive: true, force: true });
  });
  const wsUrl = `ws://127.0.0.1:${server.address().port}/ws/chat`;
  const metadataCalls = [{ type: 'jid', jid: JID }];

  const first = await startBot({ authDir, wsUrl, role: 'GUEST' });
  assert.equal(first.restored, false);
  assert.deepEqual(first.metadataCalls, metadataCalls);
  assert.deepEqual(first.followCalls, [JID]);
  assert.deepEqual(first.statuses, ['checking', 'following', 'followed']);

  const alreadyFollowing = await startBot({ authDir, wsUrl, role: 'SUBSCRIBER' });
  assert.equal(alreadyFollowing.restored, true, 'a new process reloads the same synthetic session');
  assert.deepEqual(alreadyFollowing.metadataCalls, metadataCalls);
  assert.deepEqual(alreadyFollowing.followCalls, []);
  assert.deepEqual(alreadyFollowing.statuses, ['checking', 'already-following']);

  const rejected = await startBot({ authDir, wsUrl, role: 'GUEST', rejectFollow: true });
  assert.equal(rejected.restored, true);
  assert.deepEqual(rejected.metadataCalls, metadataCalls);
  assert.deepEqual(rejected.followCalls, [JID]);
  assert.deepEqual(rejected.statuses, ['checking', 'following', 'failed']);

  // A rejection is local to the previous socket; a new process checks again.
  const notFollowing = await startBot({ authDir, wsUrl, role: 'GUEST' });
  assert.equal(notFollowing.restored, true);
  assert.deepEqual(notFollowing.metadataCalls, metadataCalls);
  assert.deepEqual(notFollowing.followCalls, [JID]);
  assert.deepEqual(notFollowing.statuses, ['checking', 'following', 'followed']);

  const optedOut = await startBot({ authDir, wsUrl, role: 'GUEST', disabled: true });
  assert.equal(optedOut.restored, true);
  assert.deepEqual(optedOut.metadataCalls, []);
  assert.deepEqual(optedOut.followCalls, []);
  assert.deepEqual(optedOut.statuses, []);
});
