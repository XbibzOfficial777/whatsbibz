// Offline tests for default/overridden loggers and teardown on setup failures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { createBibzWhats, DEFAULT_CONNECTION_CONFIG } from '../lib/index.js';

class Sink extends EventEmitter { constructor() { super(); this.lines = []; } write(line) { this.lines.push(line); return true; } }
const silent = { info() {}, warn() {}, error() {}, ok() {}, debug() {} };

async function environment(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'activity-lifecycle-'));
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const clients = [];
  t.after(async () => {
    await Promise.allSettled(clients.map((client) => client.close()));
    for (const peer of server.clients) peer.terminate();
    await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  return { root, server, clients };
}

const options = (root, server, other) => ({ authDir: path.join(root, 'auth'),
  logger: silent, banner: false, fetchLatestVersion: false, preserveSession: true,
  ...other, socketConfig: { waWebSocketUrl: `ws://127.0.0.1:${server.address().port}/ws/chat`,
    autoFollowChannel: false, fireInitQueries: false, connectTimeoutMs: 3000, ...other.socketConfig } });

test('activityLog:false retains a silent default socket logger and installs no activity logger', { timeout: 10_000 }, async (t) => {
  const { root, server, clients } = await environment(t);
  let socketLogger;
  const accepted = once(server, 'connection', { signal: AbortSignal.timeout(4000) });
  const client = await createBibzWhats(options(root, server, { activityLog: false,
    socketConfig: { makeSignalRepository(...args) { socketLogger = args[1]; return DEFAULT_CONNECTION_CONFIG.makeSignalRepository(...args); } },
  }));
  clients.push(client); await accepted;
  assert.equal(client.activityLog, null);
  assert.equal(socketLogger.level, 'silent');
  assert.doesNotThrow(() => socketLogger.warn({ neverLog: 'secret' }, 'secret'));
  await client.close();
});

test('a caller-supplied socket logger remains in control and is not silently replaced', { timeout: 10_000 }, async (t) => {
  const { root, server, clients } = await environment(t);
  const sink = new Sink(); let socketLogger, warnings = 0;
  const custom = { level: 'warn', child() { return this; }, trace() {}, debug() {}, info() {},
    warn() { warnings++; }, error() {}, fatal() {} };
  const accepted = once(server, 'connection', { signal: AbortSignal.timeout(4000) });
  const client = await createBibzWhats(options(root, server, { activityLog: { stream: sink },
    socketConfig: { logger: custom,
      makeSignalRepository(...args) { socketLogger = args[1]; return DEFAULT_CONNECTION_CONFIG.makeSignalRepository(...args); } },
  }));
  clients.push(client); await accepted;
  assert.equal(socketLogger, custom);
  const before = client.activityLog.getSnapshot().warnings;
  socketLogger.warn({ secret: 'synthetic' });
  assert.equal(warnings, 1);
  assert.equal(client.activityLog.getSnapshot().warnings, before, 'custom low-level logger owns its own reporting');
  await client.close(); assert.equal(sink.listenerCount('error'), 0);
});

test('initialization failure cleans up the activity sink without opening a socket', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'activity-init-failure-'));
  const sink = new Sink();
  try {
    await assert.rejects(createBibzWhats({ authDir: path.join(root, 'auth'), banner: false,
      logger: { info() { throw new Error('synthetic application logger failure'); } },
      activityLog: { stream: sink }, fetchLatestVersion: false,
    }), /synthetic application logger failure/);
    assert.equal(sink.listenerCount('error'), 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});
