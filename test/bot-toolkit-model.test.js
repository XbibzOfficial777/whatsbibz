// Offline model-based tests: fake time, synthetic identities and mock sockets only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createCommandRouter, createFileMessageDeduper, createSendQueue } from '../lib/BibzWhats/index.js';
import { sendVideoAsSoundSticker } from '../lib/Utils/sound-sticker.js';

function seeded(seed) {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
}
async function temporary(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'bibz-offline-model-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const msg = (id, jid, text, extra = {}) => ({ key: { id, remoteJid: jid, fromMe: false, ...extra }, message: { conversation: text } });
function fakeSock() { return { ev: new EventEmitter(), ws: { isOpen: true }, async sendMessage() { return {}; } }; }

test('deduper follows a 160-operation reference model across expiry, eviction and two restarts', async (t) => {
  const filePath = path.join(await temporary(t), 'seen.json');
  const ttlMs = 1000, maxEntries = 5, rand = seeded(0xdeadbeef);
  let now = 10_000;
  const options = { filePath, ttlMs, maxEntries, clock: () => now };
  let store = await createFileMessageDeduper(options);
  const model = new Map();
  let repeats = 0, misses = 0;
  for (let index = 0; index < 160; index++) {
    if (index === 53 || index === 107) { await store.close(); store = await createFileMessageDeduper(options); }
    const id = `synthetic-${Math.floor(rand() * 8)}`;
    const jid = `${Math.floor(rand() * 3) + 1}@s.whatsapp.net`;
    const fromMe = rand() < 0.3;
    const key = { id, remoteJid: jid, fromMe };
    const modelKey = JSON.stringify([jid, '', id, fromMe]);
    const previous = model.get(modelKey);
    const expected = previous !== undefined && previous > now;
    if (!expected) {
      for (const [entry, expiry] of model) if (expiry <= now) model.delete(entry);
      model.delete(modelKey);
      while (model.size >= maxEntries) model.delete(model.keys().next().value);
      model.set(modelKey, now + ttlMs);
      misses++;
    } else repeats++;
    assert.equal(await store.seenOrRemember(key), expected, `operation ${index}`);
    now += Math.floor(rand() * 300);
  }
  assert.ok(repeats > 0 && misses > 0);
  await store.close();
  const stored = await readFile(filePath, 'utf8');
  assert.equal(stored.includes('synthetic-'), false);
  assert.equal(stored.includes('@s.whatsapp.net'), false);
  const data = JSON.parse(stored);
  assert.ok(data.entries.length <= maxEntries);
  assert.ok(data.entries.every(([hash, expiry]) => /^[a-f0-9]{64}$/.test(hash) && Number.isSafeInteger(expiry)));
});

test('deduper rejects expiry overflow without writing a corrupt store', async (t) => {
  const filePath = path.join(await temporary(t), 'seen.json');
  const store = await createFileMessageDeduper({ filePath, ttlMs: 1000, clock: () => Number.MAX_SAFE_INTEGER - 500 });
  await assert.rejects(store.seenOrRemember({ id: 'synthetic', remoteJid: '1@s.whatsapp.net' }), /clock|expiry|range/i);
  await store.close();
  await assert.rejects(access(filePath), { code: 'ENOENT' });
});

test('one deduper instance serializes 128 simultaneous identical claims and closes safely', async (t) => {
  const filePath = path.join(await temporary(t), 'seen.json');
  const store = await createFileMessageDeduper({ filePath });
  const key = { id: 'same-synthetic-key', remoteJid: '1@s.whatsapp.net', fromMe: false };
  const claims = Array.from({ length: 128 }, () => store.seenOrRemember(key));
  const closing = store.close();
  const values = await Promise.all(claims);
  assert.equal(values.filter(value => value === false).length, 1);
  assert.equal(values.filter(value => value === true).length, 127);
  await closing;
  await assert.rejects(store.seenOrRemember(key), /closed/);
});

test('429 honors the longer Retry-After source and never retries earlier than the header', async () => {
  const cases = [
    { retryAfterMs: null, headers: { 'retry-after': '2' } },
    { retryAfterMs: '', headers: { 'retry-after': '2' } },
    { retryAfterMs: false, headers: { 'retry-after': '2' } },
    { retryAfterMs: 0, headers: { 'retry-after': '2' } },
    { retryAfterMs: 1, output: { statusCode: 429, headers: { 'retry-after': '2' } } },
    { retryAfterMs: 0, headers: { 'retry-after': new Date(Date.now() + 30_000).toUTCString() } },
  ];
  for (const fields of cases) {
    let attempts = 0;
    const error = Object.assign(new Error('synthetic 429'), { statusCode: 429 }, fields);
    const sock = { async sendMessage() { attempts++; throw error; } };
    const queue = createSendQueue({ getSocket: () => sock, intervalMs: 0, perChatIntervalMs: 0,
      maxAttempts: 3, retryBaseMs: 0, retryMaxMs: 10 });
    await assert.rejects(queue.send('synthetic-chat', { text: 'synthetic' }), /synthetic 429/);
    await queue.close();
    assert.equal(attempts, 1, 'header beyond retryMaxMs must not be shortened');
    assert.equal(queue.getStats().retried, 0);
  }
});

test('429 reads case-insensitive header representations and all conflicting sources conservatively', async () => {
  const cases = [
    ['mixed-case object', { headers: { 'Retry-After': '2' } }],
    ['conflicting objects', { output: { statusCode: 429, headers: { 'retry-after': '0' } }, headers: { 'retry-after': '2' } }],
    ['duplicate case variants', { headers: { 'retry-after': '0', 'RETRY-AFTER': '2' } }],
    ['Headers object', { headers: new Headers({ 'Retry-After': '2' }) }],
    ['Map object', { headers: new Map([['RETRY-After', '2']]) }],
    ['array of header pairs', { headers: [['X-Test', 'value'], ['Retry-After', '2']] }],
    ['flat raw header array', { headers: ['X-Test', 'value', 'Retry-After', '2'] }],
    ['malformed combined values', { headers: { 'retry-after': '1, 2' } }],
    ['impossible HTTP date', { headers: { 'retry-after': 'Sun, 31 Feb 1994 08:49:37 GMT' } }],
    ['obsolete ambiguous date', { headers: { 'retry-after': 'Sunday, 06-Nov-94 08:49:37 GMT' } }],
  ];
  const results = [];
  for (const [name, fields] of cases) {
    let attempts = 0;
    const error = Object.assign(new Error('synthetic 429'), { statusCode: 429 }, fields);
    const sock = { async sendMessage() { attempts++; throw error; } };
    const q = createSendQueue({ getSocket: () => sock, intervalMs: 0, perChatIntervalMs: 0,
      maxAttempts: 3, retryBaseMs: 0, retryMaxMs: 10 });
    await assert.rejects(q.send('synthetic-chat', { text: 'synthetic' }), actual => actual === error);
    await q.close();
    results.push([name, attempts]);
  }
  assert.deepEqual(results, cases.map(([name]) => [name, 1]));
});

test('explicit short 429 delays are honored; non-429 failures are never retried', async () => {
  let attempts = 0;
  const startTimes = [];
  const sock = { async sendMessage() {
    attempts++; startTimes.push(Date.now());
    if (attempts === 1) throw Object.assign(new Error('synthetic 429'), { status: 429, retryAfterMs: 2, headers: { 'retry-after': '0.025' } });
    return { ok: true };
  } };
  const queue = createSendQueue({ getSocket: () => sock, intervalMs: 0, perChatIntervalMs: 0,
    maxAttempts: 3, retryBaseMs: 0, retryMaxMs: 100 });
  assert.deepEqual(await queue.send('synthetic-chat', { text: 'synthetic' }), { ok: true });
  assert.equal(attempts, 2);
  assert.ok(startTimes[1] - startTimes[0] >= 25, 'must respect the longer header');
  await queue.close();
  for (const status of [0, 400, 401, 408, 500, 503]) {
    let calls = 0;
    const failing = { async sendMessage() { calls++; throw Object.assign(new Error('synthetic failure'), { statusCode: status, retryAfterMs: 0 }); } };
    const q = createSendQueue({ getSocket: () => failing, intervalMs: 0, perChatIntervalMs: 0, retryBaseMs: 0, retryMaxMs: 10 });
    await assert.rejects(q.send('synthetic-chat', { text: 'synthetic' }), /synthetic failure/);
    await q.close();
    assert.equal(calls, 1, `status ${status} must not be retried`);
  }
});

test('conflicting or malformed status sources never trigger an ambiguous retry', async () => {
  const cases = [
    { output: { statusCode: 429 }, statusCode: 500 },
    { output: { statusCode: 500 }, statusCode: 429 },
    { statusCode: 429, status: 503 },
    { statusCode: 429, status: Symbol('malformed') },
    { output: { statusCode: 'invalid' }, status: 429 },
  ];
  const attempts = [];
  for (const fields of cases) {
    let count = 0;
    const error = Object.assign(new Error('ambiguous synthetic failure'), { retryAfterMs: 0 }, fields);
    const q = createSendQueue({ getSocket: () => ({ async sendMessage() { count++; throw error; } }),
      intervalMs: 0, perChatIntervalMs: 0, maxAttempts: 3, retryBaseMs: 0, retryMaxMs: 10 });
    await assert.rejects(q.send('synthetic-chat', { text: 'synthetic' }), actual => actual === error);
    await q.close();
    attempts.push(count);
  }
  assert.deepEqual(attempts, cases.map(() => 1));
  let count = 0;
  const matching = Object.assign(new Error('synthetic 429'), { output: { statusCode: 429 }, statusCode: '429', status: 429, retryAfterMs: 0 });
  const q = createSendQueue({ getSocket: () => ({ async sendMessage() { if (++count === 1) throw matching; return 'ok'; } }),
    intervalMs: 0, perChatIntervalMs: 0, maxAttempts: 2, retryBaseMs: 0, retryMaxMs: 10 });
  assert.equal(await q.send('synthetic-chat', { text: 'synthetic' }), 'ok');
  await q.close();
  assert.equal(count, 2, 'matching 429 status sources remain retryable');
});

test('malformed status or pacing metadata fails closed and every queued promise settles', async () => {
  const badStatus = Object.assign(new Error('synthetic bad status'), { status: Symbol('status') });
  const badHeader = Object.assign(new Error('synthetic bad header'), { statusCode: 429, headers: { 'retry-after': Symbol('header') } });
  const badDelay = Object.assign(new Error('synthetic bad delay'), { statusCode: 429, retryAfterMs: -1 });
  const badStatusGetter = new Error('synthetic status getter');
  Object.defineProperty(badStatusGetter, 'status', { get() { throw new Error('synthetic getter failure'); } });
  const badDelayGetter = Object.assign(new Error('synthetic delay getter'), { statusCode: 429 });
  Object.defineProperty(badDelayGetter, 'retryAfterMs', { get() { throw new Error('synthetic getter failure'); } });
  for (const error of [badStatus, badHeader, badDelay, badStatusGetter, badDelayGetter]) {
    let attempts = 0;
    const sock = { async sendMessage() { attempts++; throw error; } };
    const q = createSendQueue({ getSocket: () => sock, intervalMs: 0, perChatIntervalMs: 0,
      maxAttempts: 3, retryBaseMs: 0, retryMaxMs: 10 });
    let timer;
    const outcome = await Promise.race([
      q.send('synthetic-chat', { text: 'synthetic' }).then(() => 'resolved', actual => actual === error ? 'rejected' : 'different-error'),
      new Promise(resolve => { timer = setTimeout(() => resolve('unsettled'), 500); }),
    ]);
    clearTimeout(timer);
    assert.equal(outcome, 'rejected');
    await q.close();
    assert.equal(attempts, 1);
  }
});

test('a mixed 18-job queue remains serial and FIFO while only 429 gets one bounded retry', async () => {
  const trace = [], attempts = new Map();
  let concurrent = 0, peak = 0;
  const sock = { async sendMessage(_jid, content) {
    concurrent++; peak = Math.max(peak, concurrent);
    trace.push(content.id);
    await delay(1);
    concurrent--;
    const count = (attempts.get(content.id) || 0) + 1; attempts.set(content.id, count);
    if (content.id % 3 === 0 && count === 1) throw Object.assign(new Error('synthetic limit'), { status: 429, retryAfterMs: 0 });
    if (content.id % 3 === 1) throw new Error('synthetic ambiguous error');
    return { id: content.id };
  } };
  const q = createSendQueue({ getSocket: () => sock, maxPending: 25, intervalMs: 0, perChatIntervalMs: 0,
    maxAttempts: 2, retryBaseMs: 0, retryMaxMs: 10 });
  const outcomes = await Promise.allSettled(Array.from({ length: 18 }, (_, id) => q.send('synthetic-chat', { id })));
  await q.close();
  assert.equal(peak, 1);
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 12);
  assert.equal(outcomes.filter(result => result.status === 'rejected').length, 6);
  const expected = Array.from({ length: 18 }, (_, id) => id % 3 === 0 ? [id, id] : [id]).flat();
  assert.deepEqual(trace, expected);
  assert.equal(q.getStats().retried, 6);
});

test('router cancels an in-flight admin authorization when the socket changes', async () => {
  const first = fakeSock(), next = fakeSock(), client = new EventEmitter(); client.sock = first;
  let releaseMetadata;
  first.groupMetadata = () => new Promise(resolve => { releaseMetadata = resolve; });
  next.groupMetadata = async (jid) => ({ id: jid, participants: [{ id: '9@lid', admin: 'admin' }] });
  let executions = 0, resolveNext;
  const nextExecuted = new Promise(resolve => { resolveNext = resolve; });
  const router = createCommandRouter({ client, authorize: () => true });
  router.command('guarded', () => { executions++; resolveNext(); }, { permission: 'admin' });
  first.ev.emit('messages.upsert', { type: 'notify', messages: [msg('old', '1@g.us', '.guarded', { participant: '9@lid' })] });
  assert.equal(typeof releaseMetadata, 'function');
  client.sock = next; client.emit('socket', next);
  releaseMetadata({ id: '1@g.us', participants: [{ id: '9@lid', admin: 'admin' }] });
  await delay(5);
  assert.equal(executions, 0);
  next.ev.emit('messages.upsert', { type: 'notify', messages: [msg('new', '1@g.us', '.guarded', { participant: '9@lid' })] });
  await Promise.race([nextExecuted, delay(1000).then(() => { throw new Error('synthetic handler timeout'); })]);
  assert.equal(executions, 1);
  router.stop();
});

test('sound-sticker sender rejects malformed destinations before conversion or mock upload', async () => {
  let uploads = 0, relays = 0;
  const sock = { user: { id: '1@s.whatsapp.net' }, async waUploadToServer() { uploads++; }, async relayMessage() { relays++; } };
  const bad = ['@s.whatsapp.net', '@lid', '@g.us', 'two words@s.whatsapp.net', '\u00001@lid', '1@g.us\n', 'status@broadcast', '1@newsletter'];
  for (const jid of bad) {
    await assert.rejects(sendVideoAsSoundSticker(sock, jid, Buffer.from('synthetic'), { ffprobePath: '/must-not-run' }), { code: 'BAD_JID' }, jid);
  }
  assert.deepEqual([uploads, relays], [0, 0]);
});
