// Entirely offline: fake client/socket, synthetic keys and local temp files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createFileMessageDeduper, messageDedupKey, createCommandRouter, createSendQueue, createBotDiagnostics, createCallDiagnostics } from '../lib/BibzWhats/index.js';

const key = (id, jid = '123@s.whatsapp.net') => ({ id, remoteJid: jid, fromMe: false });
const message = (id, text, jid) => ({ key: key(id, jid), message: { conversation: text } });
const makeSock = () => ({ ev: new EventEmitter(), ws: { isOpen: true }, sent: [], async sendMessage(...args) { this.sent.push(args); return { key: { id: 'sent' } }; } });
function clientWith(sock) { const c = new EventEmitter(); c.sock = sock; c.isConnected = () => !!c.sock?.ws?.isOpen; return c; }
const flush = () => delay(30);

async function temporary(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'bibz-toolkit-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('persistent dedupe serializes concurrent claims and survives a new instance without writing identifiers', async (t) => {
  const filePath = path.join(await temporary(t), 'store', 'seen.json');
  let now = 100_000;
  const store = await createFileMessageDeduper({ filePath, ttlMs: 1000, maxEntries: 2, clock: () => now });
  const results = await Promise.all(Array.from({ length: 20 }, () => store.seenOrRemember(key('private-message'))));
  assert.equal(results.filter((x) => x === false).length, 1);
  assert.equal(results.filter(Boolean).length, 19);
  assert.match(messageDedupKey(key('private-message')), /^[a-f0-9]{64}$/);
  assert.notEqual(messageDedupKey(key('x')), messageDedupKey({ ...key('x'), fromMe: true }));
  const text = await readFile(filePath, 'utf8');
  assert.equal(text.includes('private-message'), false);
  assert.equal(text.includes('123@s.whatsapp.net'), false);
  await store.close();
  await assert.rejects(store.seenOrRemember(key('private-message')), /closed/);
  const restarted = await createFileMessageDeduper({ filePath, ttlMs: 1000, maxEntries: 2, clock: () => now });
  assert.equal(await restarted.seenOrRemember(key('private-message')), true);
  now += 1001;
  assert.equal(await restarted.seenOrRemember(key('private-message')), false);
  await restarted.seenOrRemember(key('second'));
  await restarted.seenOrRemember(key('third'));
  assert.equal(await restarted.seenOrRemember(key('private-message')), false, 'capacity eviction is bounded, not an exactly-once guarantee');
  await restarted.close();
  await writeFile(filePath, '{broken', { mode: 0o600 });
  await assert.rejects(createFileMessageDeduper({ filePath }), /refusing to reset/);
  assert.equal(await readFile(filePath, 'utf8'), '{broken');
});

test('router enforces chat, owner and admin permission; switches sockets even without ready', async () => {
  const first = makeSock(), client = clientWith(first), events = [], errors = [];
  first.groupMetadata = async (jid) => ({ id: jid, participants: [
    { id: 'admin@lid', admin: 'admin' }, { id: 'unknown@lid', admin: null },
  ] });
  const router = createCommandRouter({ client, prefix: '!', owners: ['123@s.whatsapp.net'], allowedChats: ['123@s.whatsapp.net', 'group@g.us'],
    authorize: async (ctx, spec) => spec.permission !== 'admin' || ctx.sender === 'admin@lid', onError: (error) => errors.push(error) });
  router.use((r) => r.command('ping', async (ctx) => { events.push(['ping', ...ctx.args]); await ctx.reply('pong'); }, { aliases: ['p'] }));
  router.command('secret', (ctx) => events.push(['owner', ctx.sender]), { permission: 'owner' });
  router.command('admin', (ctx) => events.push(['admin', ctx.sender]), { permission: 'admin' });
  assert.throws(() => router.command('PING', () => {}), /Duplicate/);
  assert.throws(() => router.use(async () => {}), /synchronous/);
  first.ev.emit('messages.upsert', { type: 'append', messages: [message('1', '!ping')] });
  first.ev.emit('messages.upsert', { type: 'notify', messages: [message('2', '!p hi'), message('3', '!secret'), message('4', '!ping', '999@s.whatsapp.net')] });
  first.ev.emit('messages.upsert', { type: 'notify', messages: [
    { key: { ...key('5', 'group@g.us'), participant: 'unknown@lid' }, message: { conversation: '!admin' } },
    { key: { ...key('6', 'group@g.us'), participant: 'admin@lid' }, message: { conversation: '!admin' } },
    { key: { ...key('7', 'group@g.us') }, message: { conversation: '!admin' } },
  ] });
  await flush();
  assert.deepEqual([...events].sort((a, b) => a[0].localeCompare(b[0])), [['admin', 'admin@lid'], ['owner', '123@s.whatsapp.net'], ['ping', 'hi']]);
  assert.equal(first.sent.length, 1);
  assert.equal(first.sent[0][2].quoted.key.id, '2');
  const second = makeSock(); client.sock = second; client.emit('socket', second);
  first.ev.emit('messages.upsert', { type: 'notify', messages: [message('8', '!ping')] });
  second.ev.emit('messages.upsert', { type: 'notify', messages: [message('9', '!ping yes')] });
  await flush();
  assert.deepEqual(events.at(-1), ['ping', 'yes']);
  assert.equal(first.ev.listenerCount('messages.upsert'), 0);
  router.stop(); router.stop();
  assert.equal(second.ev.listenerCount('messages.upsert'), 0);
  assert.deepEqual(errors, []);
});

test('group admin is matched against server-provided aliases and metadata failure denies access', async () => {
  const sock = makeSock(), client = clientWith(sock), errors = [];
  let called = 0, rejectMetadata = false;
  sock.groupMetadata = async (jid) => {
    if (rejectMetadata) throw new Error('synthetic metadata failure');
    return { id: jid, participants: [{ id: '123@s.whatsapp.net', lid: '444@lid', admin: 'superadmin' }] };
  };
  const router = createCommandRouter({ client, onError: (err) => errors.push(err) });
  router.command('admin', () => { called++; }, { permission: 'admin' });
  const groupMessage = (id, participant) => ({ key: { ...key(id, 'group@g.us'), participant }, message: { conversation: '.admin' } });
  sock.ev.emit('messages.upsert', { type: 'notify', messages: [groupMessage('a', '444@lid'), groupMessage('b', '123@lid')] });
  await flush();
  assert.equal(called, 1, 'only the actual metadata alias is authorized');
  rejectMetadata = true;
  sock.ev.emit('messages.upsert', { type: 'notify', messages: [groupMessage('c', '444@lid')] });
  await flush();
  assert.equal(called, 1); assert.equal(errors.length, 1);
  router.stop();
});

test('router persistent claim filters duplicate deliveries, ignores own messages and fails admin closed', async (t) => {
  const store = await createFileMessageDeduper({ filePath: path.join(await temporary(t), 'seen.json') });
  const sock = makeSock(), client = clientWith(sock); let count = 0;
  const router = createCommandRouter({ client, deduper: store });
  router.command('ping', () => { count++; });
  router.command('admin', () => { count += 100; }, { permission: 'admin' });
  const own = message('own', '.ping'); own.key.fromMe = true;
  sock.ev.emit('messages.upsert', { type: 'notify', messages: [message('same', '.ping'), message('same', '.ping'), own, message('a', '.admin')] });
  await flush();
  assert.equal(count, 1);
  router.stop(); await store.close();
});

test('queue is FIFO, rate-limited, retries explicit 429 and never retries ambiguous failures', async () => {
  const calls = [], counts = new Map();
  const sock = { ws: { isOpen: true }, async sendMessage(jid, content) {
    calls.push({ jid, id: content.id, at: Date.now() });
    const n = (counts.get(content.id) || 0) + 1; counts.set(content.id, n);
    if (content.id === 'limited' && n === 1) throw Object.assign(new Error('429'), { statusCode: 429, retryAfterMs: 15 });
    if (content.id === 'uncertain') throw new Error('ambiguous timeout');
    return { id: content.id };
  } };
  const q = createSendQueue({ getSocket: () => sock, intervalMs: 0, perChatIntervalMs: 10, retryBaseMs: 1, retryMaxMs: 100 });
  const one = q.send('a', { id: 'limited' });
  const two = q.send('a', { id: 'next' });
  const three = q.send('b', { id: 'uncertain' });
  const rejected = assert.rejects(three, /ambiguous timeout/);
  assert.deepEqual(await one, { id: 'limited' });
  assert.deepEqual(await two, { id: 'next' });
  await rejected;
  assert.deepEqual(calls.map((c) => c.id), ['limited', 'limited', 'next', 'uncertain']);
  assert.ok(calls[1].at - calls[0].at >= 12);
  assert.ok(calls[2].at - calls[1].at >= 8);
  assert.equal(counts.get('uncertain'), 1);
  assert.deepEqual(q.getStats(), { pending: 0, active: 0, paused: false, closed: false, sent: 2, failed: 1, retried: 1 });
  await q.close();
});

test('queue capacity, pause, close and oversized Retry-After do not drop or resend silently', async () => {
  let calls = 0;
  const sock = { async sendMessage() { calls++; throw Object.assign(new Error('limited'), { statusCode: 429, retryAfterMs: 10_000 }); } };
  const q = createSendQueue({ getSocket: () => sock, maxPending: 1, intervalMs: 0, perChatIntervalMs: 0, retryBaseMs: 0, retryMaxMs: 20 });
  q.pause();
  const pending = q.send('a', { text: 'a' });
  await assert.rejects(q.send('b', { text: 'b' }), { code: 'QUEUE_FULL' });
  assert.equal(calls, 0);
  q.resume();
  await assert.rejects(pending, /limited/);
  assert.equal(calls, 1, 'must not retry earlier than the requested Retry-After');
  q.pause();
  const cancelled = q.send('b', { text: 'b' });
  const rejection = assert.rejects(cancelled, { code: 'QUEUE_CLOSED' });
  await q.close(); await rejection;
  await assert.rejects(q.send('b', { text: 'x' }), { code: 'QUEUE_CLOSED' });
});

test('health and call diagnostics expose only categorical aggregates and detach listeners', () => {
  const first = makeSock(), client = clientWith(first);
  const bot = createBotDiagnostics({ client, queue: { getStats: () => ({ pending: 2, active: 1, sent: 3, secret: 'SESSION_SECRET' }) } });
  first.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { statusCode: 408, message: 'PRIVATE_TOKEN' } } });
  client.emit('reconnecting', {});
  const second = makeSock(); client.sock = second; client.emit('socket', second);
  second.ev.emit('connection.update', { connection: 'open' });
  const health = bot.getSnapshot();
  assert.equal(health.state, 'connected'); assert.equal(health.reconnects, 1); assert.equal(health.lastDisconnectCode, 408);
  assert.equal(JSON.stringify(health).includes('PRIVATE_TOKEN'), false);
  assert.equal(JSON.stringify(health).includes('SESSION_SECRET'), false);
  bot.stop(); assert.equal(second.ev.listenerCount('connection.update'), 0);

  const call = new EventEmitter(); call.ended = false;
  const voip = { getStats: () => ({ connected: true, callActive: true, callState: 1, relay: { connectionFailures: 3, ip: 'PRIVATE_IP' }, audio: { underflowChunks: 2 } }) };
  const diag = createCallDiagnostics({ voip, maxEvents: 2 });
  diag.observeCall(call); call.emit('ringing');
  diag.record({ component: 'relay', code: 'ICE_FAILED', ip: 'PRIVATE_IP', token: 'PRIVATE_TOKEN' });
  diag.record({ component: 'PRIVATE_TOKEN', code: 'PRIVATE_TOKEN' });
  const snapshot = diag.getSnapshot();
  assert.equal(snapshot.phase, 'ringing'); assert.equal(snapshot.relay.connectionFailures, 3); assert.equal(snapshot.events[1].code, 'OTHER');
  assert.ok(snapshot.hints.length >= 1);
  assert.equal(JSON.stringify(snapshot).includes('PRIVATE_'), false);
  call.emit('ended', 'PRIVATE_REASON'); assert.equal(diag.getSnapshot().phase, 'ended');
  diag.stop(); assert.equal(call.listenerCount('ringing'), 0);
});
