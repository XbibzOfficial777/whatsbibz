// Offline-only: fake socket events or a local WebSocket, never WhatsApp.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { Writable } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocketServer } from 'ws';
import { createBibzWhats, createBotActivityLogger, createCommandRouter, DEFAULT_CONNECTION_CONFIG } from '../lib/index.js';

const makeSocket = () => ({ ev: new EventEmitter(), sendMessage: async () => ({}) });
const makeClient = (sock) => Object.assign(new EventEmitter(), { sock });
const tick = () => new Promise((resolve) => setImmediate(resolve));
class Sink extends EventEmitter {
  constructor() { super(); this.chunks = []; this.backpressure = false; }
  write(chunk) { this.chunks.push(chunk); return !this.backpressure; }
}
const message = (text, id = 'NEVER_LOG_ID', fromMe = false) => ({
  key: { remoteJid: '111111111@s.whatsapp.net', id, fromMe },
  message: { conversation: text },
});

test('aggregates messages and router commands/errors without recording payload or identifiers', async () => {
  const sock = makeSocket(), client = makeClient(sock), sink = new Sink();
  const log = createBotActivityLogger({ client, stream: sink, intervalMs: 50 });
  client.activityLog = log;
  const router = createCommandRouter({ client, prefix: '!', allowedChats: ['111111111@s.whatsapp.net'] });
  router.command('safe', () => {});
  router.command('fail', () => { throw new Error('NEVER_LOG_ERROR'); });
  sock.ev.emit('messages.upsert', { type: 'append', messages: [message('NEVER_LOG_HISTORY')] });
  sock.ev.emit('messages.upsert', { type: 'notify', messages: [
    message('NEVER_LOG_CONTENT'), message('!safe NEVER_LOG_ARGUMENT'), message('!notregistered'),
    message('!fail'), message('!safe own', 'own-id', true),
  ] });
  await tick();
  assert.deepEqual(log.getSnapshot(), {
    messages: 4, commands: 3, warnings: 0, errors: 1,
    pending: { messages: 4, commands: 3, warnings: 0, errors: 1 }, blocked: false, failed: false, stopped: false,
  });
  assert.equal(sink.chunks.length, 0, 'events are aggregated instead of one write per message');
  await delay(80);
  assert.deepEqual(sink.chunks, ['[WhatsBibz] message=4 command=3 error=1\n']);
  const output = sink.chunks.join('');
  for (const secret of ['NEVER_LOG_', '111111111', '!safe', '!fail', 'notregistered', 'own-id']) {
    assert.equal(output.includes(secret), false);
  }
  router.stop(); log.stop();
  assert.equal(sock.ev.listenerCount('messages.upsert'), 0);
  assert.equal(client.listenerCount('socket'), 0);
  assert.equal(sink.listenerCount('error'), 0);
});

test('one listener follows socket replacement, supports own messages and stop flushes once', () => {
  const first = makeSocket(), second = makeSocket(), client = makeClient(first), sink = new Sink();
  const log = createBotActivityLogger({ client, stream: sink, intervalMs: 60_000, includeOwn: true });
  first.ev.emit('messages.upsert', { type: 'notify', messages: [message('first', 'id1', true)] });
  client.sock = second; client.emit('socket', second); client.emit('socket', second);
  first.ev.emit('messages.upsert', { type: 'notify', messages: [message('old')] });
  second.ev.emit('messages.upsert', { type: 'notify', messages: [message('next', 'id2', true)] });
  assert.equal(first.ev.listenerCount('messages.upsert'), 0);
  assert.equal(second.ev.listenerCount('messages.upsert'), 1);
  assert.equal(log.getSnapshot().messages, 2);
  log.recordWarning(); log.recordError(); log.recordCommand();
  log.stop(); log.stop();
  assert.deepEqual(sink.chunks, ['[WhatsBibz] message=2 command=1 warning=1 error=1\n']);
  assert.equal(log.getSnapshot().stopped, true);
  assert.equal(second.ev.listenerCount('messages.upsert'), 0);
  log.recordError(); assert.equal(log.getSnapshot().errors, 1);
});

test('large bursts use counters and a single scheduled output, not an event queue', async () => {
  const sock = makeSocket(), client = makeClient(sock), sink = new Sink();
  const log = createBotActivityLogger({ client, stream: sink, intervalMs: 50 });
  const one = message('NEVER_LOG_CONTENT');
  for (let i = 0; i < 10_000; i++) sock.ev.emit('messages.upsert', { type: 'notify', messages: [one] });
  assert.equal(log.getSnapshot().messages, 10_000);
  assert.equal(log.getSnapshot().pending.messages, 10_000);
  assert.equal(sink.chunks.length, 0);
  await delay(80);
  assert.deepEqual(sink.chunks, ['[WhatsBibz] message=10000\n']);
  await delay(70); assert.equal(sink.chunks.length, 1, 'no idle output');
  log.stop();
});

test('backpressure coalesces into bounded counters until drain; stop detaches listeners', async () => {
  const sock = makeSocket(), client = makeClient(sock), sink = new Sink();
  const log = createBotActivityLogger({ client, stream: sink, intervalMs: 50 });
  sink.backpressure = true;
  log.recordWarning(); assert.equal(log.flush(), true);
  assert.equal(log.getSnapshot().blocked, true);
  assert.equal(sink.listenerCount('drain'), 1);
  for (let i = 0; i < 5000; i++) log.recordError();
  await delay(80);
  assert.equal(sink.chunks.length, 1, 'never write repeatedly while blocked');
  assert.equal(log.getSnapshot().pending.errors, 5000);
  sink.backpressure = false; sink.emit('drain');
  await delay(80);
  assert.deepEqual(sink.chunks, ['[WhatsBibz] warning=1\n', '[WhatsBibz] error=5000\n']);
  log.stop();
  assert.equal(sink.listenerCount('drain'), 0);
  assert.equal(sink.listenerCount('error'), 0);
});

test('broken sinks cannot throw through bot handlers and do not retry or disclose raw errors', async () => {
  const client = makeClient(makeSocket()), sink = new Sink();
  sink.write = () => { throw new Error('NEVER_LOG_STREAM_ERROR'); };
  const log = createBotActivityLogger({ client, stream: sink, intervalMs: 50 });
  log.recordError(); assert.equal(log.flush(), false);
  assert.equal(log.getSnapshot().failed, true);
  assert.doesNotThrow(() => { log.recordWarning(); log.stop(); });
  await tick(); // retain the temporary guard through a possible asynchronous error event
  assert.equal(sink.listenerCount('error'), 0);
  const otherSink = new Sink();
  const other = createBotActivityLogger({ client, stream: otherSink });
  otherSink.emit('error', new Error('NEVER_LOG_STREAM_ERROR'));
  assert.equal(other.getSnapshot().failed, true); other.stop();
});

test('option validation, malformed events and idle timers are safe', () => {
  const client = makeClient(makeSocket());
  for (const options of [
    { intervalMs: 49 }, { intervalMs: 60_001 }, { intervalMs: NaN },
    { includeOwn: 1 }, { stream: {} },
  ]) assert.throws(() => createBotActivityLogger({ client, ...options }), TypeError);
  const sink = new Sink(), log = createBotActivityLogger({ client, stream: sink });
  client.sock.ev.emit('messages.upsert', null);
  client.sock.ev.emit('messages.upsert', { type: 'notify', messages: [null, undefined] });
  client.sock.ev.emit('messages.upsert', { get type() { throw new Error('secret'); } });
  assert.equal(log.getSnapshot().errors, 1);
  assert.doesNotThrow(() => log.stop());
  assert.deepEqual(sink.chunks, ['[WhatsBibz] error=1\n']);
  const code = `
    import { EventEmitter } from 'node:events';
    import { createBotActivityLogger } from './lib/BibzWhats/activity-log.js';
    const c = Object.assign(new EventEmitter(), { sock: { ev: new EventEmitter() } });
    createBotActivityLogger({ client: c, intervalMs: 60000, stream: { write() { return true; } } }).recordError();
    process.stdout.write('DONE');
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 1000,
  });
  assert.equal(child.status, 0, child.stderr); assert.equal(child.stdout, 'DONE');
});

test('real wrapper installs a privacy-only socket logger and shuts the activity logger down', { timeout: 10_000 }, async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'activity-wrapper-'));
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  let client;
  t.after(async () => {
    await client?.close();
    for (const peer of server.clients) peer.terminate();
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const silent = { info() {}, warn() {}, error() {}, ok() {}, debug() {} };
  const sink = new Sink(); let socketLogger;
  const accepted = once(server, 'connection', { signal: AbortSignal.timeout(4000) });
  client = await createBibzWhats({ authDir: path.join(root, 'auth'), logger: silent, banner: false,
    fetchLatestVersion: false, preserveSession: true, activityLog: { stream: sink, intervalMs: 50 },
    socketConfig: { waWebSocketUrl: `ws://127.0.0.1:${server.address().port}/ws/chat`, connectTimeoutMs: 3000,
      autoFollowChannel: false, fireInitQueries: false,
      makeSignalRepository(...args) { socketLogger = args[1]; return DEFAULT_CONNECTION_CONFIG.makeSignalRepository(...args); },
    },
  });
  await accepted;
  const baseline = client.activityLog.getSnapshot();
  socketLogger.debug({ secret: 'NEVER_LOG_DEBUG' }, 'ignored');
  socketLogger.warn({ secret: 'NEVER_LOG_SOCKET_WARNING' }, 'NEVER_LOG_MESSAGE');
  socketLogger.child({ secret: 'NEVER_LOG_BINDING' }).error({ secret: 'NEVER_LOG_SOCKET_ERROR' }, 'NEVER_LOG_MESSAGE');
  client.sock.ev.emit('messages.upsert', { type: 'notify', messages: [message('NEVER_LOG_CONTENT')] });
  await delay(80);
  const snapshot = client.activityLog.getSnapshot();
  assert.equal(snapshot.messages - baseline.messages, 1);
  assert.equal(snapshot.warnings - baseline.warnings, 1);
  assert.equal(snapshot.errors - baseline.errors, 1);
  const output = sink.chunks.join('');
  assert.match(output, /message=1/); assert.match(output, /warning=1/); assert.match(output, /error=1/);
  assert.doesNotMatch(output, /NEVER_LOG|111111111/);
  await client.close();
  assert.equal(client.activityLog.getSnapshot().stopped, true);
  assert.equal(sink.listenerCount('error'), 0);
});

test('asynchronous Writable failure after stop is caught and its guard is removed', async () => {
  class Broken extends Writable {
    _write(_chunk, _encoding, callback) { setTimeout(() => callback(new Error('NEVER_LOG_ASYNC')), 5); }
  }
  const stream = new Broken(), client = makeClient(makeSocket());
  const log = createBotActivityLogger({ client, stream });
  log.recordError(); log.stop();
  await delay(50);
  assert.equal(log.getSnapshot().failed, true);
  assert.equal(stream.listenerCount('error'), 0);
  assert.equal(client.listenerCount('socket'), 0);
});

test('stop is safe if a custom sink re-enters the logger during its final flush', () => {
  const client = makeClient(makeSocket()); let log, writes = 0;
  const stream = { write() { writes++; log.recordError(); log.stop(); return false; } };
  log = createBotActivityLogger({ client, stream });
  log.recordCommand(); log.stop();
  assert.equal(writes, 1);
  assert.equal(log.getSnapshot().commands, 1);
  assert.equal(log.getSnapshot().errors, 0);
  assert.equal(log.getSnapshot().stopped, true);
});
