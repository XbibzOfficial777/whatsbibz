// Opt-in example exercised with synthetic events, a fake bridge and no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createCommandRouter } from '../lib/BibzWhats/commands.js';
import { registerCallMp3 } from '../example/callmp3-command.js';

const owner = '111111111@s.whatsapp.net', stranger = '222222222@s.whatsapp.net';
function setup() {
  const client = new EventEmitter();
  const sock = { ev: new EventEmitter(), replies: [], async sendMessage(jid, content) { this.replies.push({ jid, content }); } };
  client.sock = sock;
  const router = createCommandRouter({ client, owners: [owner], allowedChats: [owner, stranger] });
  const calls = [], bridges = [];
  let resolveEnd;
  const ended = new Promise(resolve => { resolveEnd = resolve; });
  const config = {
    songs: { contoh: 'https://u.pone.rs/axpaolfr.mp3' }, recipients: { teman: '15555550123' }, allowedHosts: ['u.pone.rs'],
    createVoip(options) {
      const bridge = { options, disconnects: 0, async connectWithSocket(given) { assert.equal(given, sock); },
        async callMp3(phone, opts) { calls.push({ phone, opts }); return { waitForEnd: () => ended, end() { resolveEnd('shutdown'); } }; },
        disconnect() { this.disconnects++; resolveEnd('disconnect'); },
      };
      bridges.push(bridge); return bridge;
    },
  };
  let id = 0;
  const send = (chat, text) => sock.ev.emit('messages.upsert', { type: 'notify', messages: [{
    key: { remoteJid: chat, fromMe: false, id: `synthetic-${++id}` }, message: { conversation: text },
  }] });
  return { client, sock, router, config, calls, bridges, send, resolveEnd };
}

test('example only registers explicitly and uses owner, fixed recipient and fixed song aliases', async () => {
  const f = setup();
  f.send(owner, '.callmp3 teman contoh'); await delay(20);
  assert.equal(f.calls.length, 0, 'starter does not enable this example automatically');
  const plugin = registerCallMp3(f.router, f.config);
  try {
    f.send(stranger, '.callmp3 teman contoh'); await delay(20);
    assert.equal(f.calls.length, 0, 'non-owner cannot call');
    f.send(owner, '.callmp3 teman https://evil.example/song.mp3'); await delay(20);
    assert.equal(f.calls.length, 0, 'chat-supplied URLs are not used');
    f.send(owner, '.callmp3 19999999999 contoh'); await delay(20);
    assert.equal(f.calls.length, 0, 'chat-supplied numbers are not used');
    f.send(owner, '.callmp3 teman contoh'); await delay(20);
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].phone, f.config.recipients.teman);
    assert.equal(f.calls[0].opts.url, f.config.songs.contoh);
    assert.deepEqual(f.bridges[0].options.mp3AllowedHosts, ['u.pone.rs']);
    f.send(owner, '.callmp3 teman contoh'); await delay(20);
    assert.equal(f.calls.length, 1, 'no concurrent or repeated call');
    assert.ok(f.sock.replies.some(r => /sedang disiapkan atau berjalan/i.test(r.content.text)));
    f.resolveEnd('audio_finished'); await delay(20);
    assert.equal(f.bridges[0].disconnects, 1, 'bridge is cleaned up on completion');
    assert.ok(f.sock.replies.some(r => /bukan bukti audio terdengar/i.test(r.content.text)));
  } finally { plugin.stop(); f.router.stop(); }
});

test('stopping the example disconnects an in-flight bridge and ignores subsequent commands', async () => {
  const f = setup(), plugin = registerCallMp3(f.router, f.config);
  try {
    f.send(owner, '.callmp3 teman contoh'); await delay(20);
    assert.equal(f.calls.length, 1);
    plugin.stop(); await delay(20);
    assert.ok(f.bridges[0].disconnects >= 1);
    f.send(owner, '.callmp3 teman contoh'); await delay(20);
    assert.equal(f.calls.length, 1);
  } finally { plugin.stop(); f.router.stop(); }
});

test('example refuses empty or inconsistent trusted configuration before connecting', () => {
  const f = setup();
  try {
    for (const bad of [
      { ...f.config, allowedHosts: [] }, { ...f.config, allowedHosts: ['*.pone.rs'] },
      { ...f.config, allowedHosts: ['127.0.0.1'] }, { ...f.config, songs: {} },
      { ...f.config, songs: { example: 'http://u.pone.rs/a.mp3' } },
      { ...f.config, songs: { example: 'https://evil.example/a.mp3' } },
      { ...f.config, recipients: { x: 'call 15555550123' } },
    ]) assert.throws(() => registerCallMp3(f.router, bad), TypeError);
    assert.equal(f.bridges.length, 0);
  } finally { f.router.stop(); }
});

test('bridge initialization is time-bounded and stop cancels an unresolved initialization', async () => {
  for (const stopEarly of [false, true]) {
    const f = setup();
    let disconnects = 0, calls = 0;
    const plugin = registerCallMp3(f.router, { ...f.config, bridgeInitTimeoutMs: 100,
      createVoip: () => ({ connectWithSocket: () => new Promise(() => {}),
        callMp3() { calls++; }, disconnect() { disconnects++; } }) });
    try {
      f.send(owner, '.callmp3 teman contoh');
      await delay(20);
      if (stopEarly) plugin.stop();
      await delay(140);
      assert.ok(disconnects >= 1);
      assert.equal(calls, 0);
      if (!stopEarly) assert.ok(f.sock.replies.some(r => /gagal disiapkan/i.test(r.content.text)));
    } finally { plugin.stop(); f.router.stop(); }
  }
});
