// Ensure starter refuses to connect until its operator configures an allow-list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('starter fails before connecting when the chat allow-list is empty', () => {
  const script = fileURLToPath(new URL('../example/starter-bot.js', import.meta.url));
  const p = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 10_000,
    env: { ...process.env, WHATSBIBZ_ALLOWED_CHATS: '', WHATSBIBZ_AUTO_FOLLOW: '1', WHATSBIBZ_BANNER: '0' } });
  assert.equal(p.status, 1);
  assert.match(p.stderr, /WHATSBIBZ_ALLOWED_CHATS/);
  assert.doesNotMatch(p.stdout, /pairing code|TERHUBUNG/i);
});
