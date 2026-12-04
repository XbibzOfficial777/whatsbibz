// Full callMp3 URL flow, but DNS, HTTPS, WhatsApp socket, signaling and WASM are mocked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import https from 'node:https';
import { Resolver } from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';

const fixture = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
  'sine=frequency=730:sample_rate=44100:duration=0.2', '-c:a', 'libmp3lame', '-f', 'mp3', 'pipe:1'],
  { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
const capable = fixture.status === 0 && spawnSync('ffprobe', ['-version'], { stdio: 'ignore', timeout: 5000 }).status === 0;

test('URL is bounded and pinned before a mock dial; failures and disconnect never dial',
  { skip: capable ? false : 'requires FFmpeg, libmp3lame and FFprobe', timeout: 6_000 }, async () => {
    const originalRequest = https.request, originalResolve4 = Resolver.prototype.resolve4;
    const requests = []; let mode = 'ok', callbacks, feederOpts, targetLookups = 0, dials = 0;
    Resolver.prototype.resolve4 = async (host) => { assert.equal(host, 'music.example'); return ['93.184.216.34']; };
    https.request = (url, options, callback) => {
      const req = new EventEmitter(); req.destroyed = false;
      req.destroy = () => { req.destroyed = true; };
      req.end = () => queueMicrotask(() => {
        if (req.destroyed || mode === 'hang') return;
        const res = new PassThrough(); res.statusCode = mode === 'redirect' ? 302 : 200;
        res.headers = mode === 'redirect' ? { location: 'http://127.0.0.1/secret' }
          : { 'content-type': 'audio/mpeg', 'content-length': String(fixture.stdout.length) };
        callback(res);
        if (!res.destroyed) res.end(fixture.stdout);
      });
      requests.push({ url, options, req }); return req;
    };
    syncBuiltinESMExports();
    let client;
    try {
      const { VoipClient, CallState } = await import('../lib/VoIP/index.js');
      const ws = new EventEmitter(); ws.isOpen = true;
      const sock = { ws, ev: new EventEmitter(), authState: { creds: { me: { id: '111111111@s.whatsapp.net' } },
        keys: { async get() { return {}; }, async set() {} } }, async presenceSubscribe() {} };
      const engine = { async initialize() {}, initVoipStack() {}, async waitForVoipStackReady() {}, updateNetworkMedium() {},
        startCall() { dials++; }, endCall() {}, setMute() {}, destroy() {}, malloc() { return 16; }, free() {},
        sendAudioData() { return true; }, handleOnTransportMessage() {}, updateIceRtt() {} };
      client = new VoipClient({ mp3AllowedHosts: ['music.example'], _delay: async () => {},
        _createEngine: cfg => { callbacks = cfg.callbacks; return engine; },
        _createRelay: () => ({ async ensureReady() {}, async closeAll() {} }),
        _createSignaling: () => ({ async init() {}, attachEngine() {}, destroy() {},
          async resolveLid() { targetLookups++; return '987654321@lid'; }, async discoverPeerDevices() { return []; },
          async ensureSessionsForPeers() {}, async issueTcToken() {}, async ensureTcToken() { return Buffer.alloc(0); } }),
        _createAudioFeeder: (_rate, _channels, _frames, _sink, source, options) => {
          assert.equal(source, 'mp3-buffer'); feederOpts = options;
          return { start() {}, stop() {}, bytesProduced: 0, chunksEmitted: 0, underflowChunks: 0, droppedChunks: 0 };
        },
      });
      await client.connectWithSocket(sock);
      const url = 'https://music.example/a.mp3?token=private';
      const call = await client.callMp3('15555550123', { url, durationMs: 10_000, connectTimeoutMs: 5_000, audioEndGraceMs: 0 });
      assert.equal(dials, 1); assert.equal(targetLookups, 1); assert.equal(requests.length, 1);
      assert.equal(requests[0].options.servername, 'music.example');
      await new Promise((resolve, reject) => requests[0].options.lookup('music.example', {}, (error, address, family) => {
        if (error) return reject(error);
        try { assert.equal(address, '93.184.216.34'); assert.equal(family, 4); resolve(); } catch (e) { reject(e); }
      }));
      callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Active, call_id: call.callId } }));
      callbacks.onAudioCaptureInit({ sampleRate: 16000, channels: 1, framesPerChunk: 320 }); callbacks.onAudioCaptureStart();
      assert.equal(feederOpts.inputFormat, 'mp3'); assert.deepEqual(feederOpts.inputBytes, fixture.stdout);
      assert.ok(!JSON.stringify(client.getStats()).includes('private'));
      call.end(); assert.equal(await call.waitForEnd(), 'hangup');
      mode = 'redirect';
      await assert.rejects(client.callMp3('15555550123', { url }), { code: 'MP3_REDIRECT_NOT_ALLOWED' });
      assert.equal(targetLookups, 1); assert.equal(dials, 1);
      mode = 'hang';
      const pending = client.callMp3('15555550123', { url });
      await delay(20); client.disconnect();
      await assert.rejects(pending, { code: 'MP3_ABORTED' });
      assert.equal(requests.at(-1).req.destroyed, true);
      assert.equal(targetLookups, 1); assert.equal(dials, 1);
    } finally {
      client?.disconnect();
      https.request = originalRequest; Resolver.prototype.resolve4 = originalResolve4; syncBuiltinESMExports();
    }
  });
