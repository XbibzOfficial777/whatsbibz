// Integration with the real wrapper and event buffer, over a local fake WebSocket.
// Auth, open events and outgoing messages are synthetic; no WhatsApp is contacted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Boom } from '@hapi/boom';
import { WebSocketServer } from 'ws';
import { createBibzWhats, createBotDiagnostics, createCommandRouter, createFileMessageDeduper, createSendQueue } from '../lib/index.js';

const silent = { info() {}, warn() {}, error() {}, ok() {}, debug() {} };
const jid = '123@s.whatsapp.net';
const msg = (id) => ({ key: { id, remoteJid: jid, fromMe: false }, message: { conversation: '.ping' } });

test('real wrapper: command router, dedup and queue follow socket replacement without duplicate replies', { timeout: 10_000 }, async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'bibz-toolkit-wrapper-'));
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  let client, store, queue, router, health;
  t.after(async () => {
    router?.stop(); health?.stop();
    await Promise.allSettled([queue?.close(), client?.close()]);
    await store?.close();
    for (const peer of server.clients) peer.terminate();
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const accepted = once(server, 'connection', { signal: AbortSignal.timeout(4000) });
  client = await createBibzWhats({ authDir: path.join(root, 'auth'), preserveSession: true, logger: silent,
    banner: false, fetchLatestVersion: false, readyOnEveryConnect: false, reconnectStepMs: 20, reconnectMaxMs: 20,
    socketConfig: { waWebSocketUrl: `ws://127.0.0.1:${server.address().port}/ws/chat`, connectTimeoutMs: 3000,
      fireInitQueries: false, autoFollowChannel: false } });
  await accepted;
  store = await createFileMessageDeduper({ filePath: path.join(root, 'state', 'seen.json') });
  queue = createSendQueue({ getSocket: () => client.sock, intervalMs: 0, perChatIntervalMs: 0 });
  health = createBotDiagnostics({ client, queue });
  router = createCommandRouter({ client, deduper: store, allowedChats: [jid] });
  router.command('ping', async (ctx) => queue.send(ctx.chatId, { text: 'pong' }, { quoted: ctx.message }));
  const sent = [], sentEvents = new EventEmitter();
  const intercept = (sock, label) => { sock.sendMessage = async (_jid, content, options) => {
    sent.push({ label, text: content.text, id: options.quoted.key.id }); sentEvents.emit('sent'); return { key: { id: 'fake' } };
  }; };
  let ready = 0; client.on('ready', () => ready++);
  const first = client.sock; intercept(first, 'first');
  first.ev.emit('connection.update', { connection: 'open' });
  const firstSent = once(sentEvents, 'sent', { signal: AbortSignal.timeout(3000) });
  first.ev.emit('messages.upsert', { type: 'notify', messages: [msg('same')] });
  await firstSent;
  assert.equal(ready, 1); assert.deepEqual(sent, [{ label: 'first', text: 'pong', id: 'same' }]);

  const socketEvent = once(client, 'socket', { signal: AbortSignal.timeout(3000) });
  const nextAccepted = once(server, 'connection', { signal: AbortSignal.timeout(3000) });
  await first.end(new Boom('synthetic disconnect', { statusCode: 408 }));
  const [second] = await socketEvent; await nextAccepted;
  assert.notEqual(first, second); intercept(second, 'second');
  second.ev.emit('connection.update', { connection: 'open' });
  const secondSent = once(sentEvents, 'sent', { signal: AbortSignal.timeout(3000) });
  second.ev.emit('messages.upsert', { type: 'notify', messages: [msg('same'), msg('new')] });
  await secondSent; await delay(30);
  assert.deepEqual(sent, [{ label: 'first', text: 'pong', id: 'same' }, { label: 'second', text: 'pong', id: 'new' }]);
  assert.equal(ready, 1, 'router does not rely on repeated ready');
  assert.equal(health.getSnapshot().reconnects, 1);
  assert.equal(queue.getStats().sent, 2);
});
