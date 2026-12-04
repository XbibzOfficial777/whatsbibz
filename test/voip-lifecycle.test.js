import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { ActiveCall, VoipClient, CallState } from '../lib/VoIP/index.js';
import { NodeWorkerMessagePort, WasmEngine } from '../lib/VoIP/wasm-engine.js';
import { SignalingBridge } from '../lib/VoIP/signaling.js';
import { AudioFeeder } from '../lib/VoIP/audio-feeder.js';
import { spawnSync } from 'node:child_process';

function setup(overrides = {}) {
  const ws = new EventEmitter(); ws.isOpen = true;
  const sock = { ws, ev: new EventEmitter(), authState: { creds: { me: { id: '6281111111111@s.whatsapp.net', lid: '123456789@lid' } }, keys: { async set() {}, async get() { return {}; } } }, async presenceSubscribe() {} };
  const diagnostics = [], state = { calls: [], stopped: 0, freed: [], sent: [], closed: 0, destroyed: 0, signalDestroyed: 0 };
  const signal = {
    async init() {}, attachEngine() {}, destroy() { state.signalDestroyed++; },
    async resolveLid() { return '987654321@lid'; }, async discoverPeerDevices() { return ['987654321:1@lid']; },
    async ensureSessionsForPeers() {}, async issueTcToken() {}, async ensureTcToken() { return Buffer.from([1]); },
    processIncomingCall() { state.incoming = (state.incoming || 0) + 1; }, processIncomingReceipt() {}, sendSignaling() {},
    ...overrides.signal,
  };
  const relay = { async ensureReady() {}, async closeAll() { state.closed++; }, getStats() { return { sentPackets: 0, receivedPackets: 0 }; }, send() { return 1; }, updateRelayList() {}, ...overrides.relay };
  let callbacks, feederOptions;
  const engine = {
    async initialize() {}, initVoipStack() {}, async waitForVoipStackReady() {}, updateNetworkMedium() {},
    startCall(opts) { state.calls.push(opts); if (overrides.startError) throw new Error('private engine error'); },
    endCall() { state.ended = (state.ended || 0) + 1; }, setMute() {}, destroy() { state.destroyed++; },
    malloc() { return 16; }, free(ptr) { state.freed.push(ptr); }, sendAudioData(chunk, ptr) { state.sent.push([chunk, ptr]); },
    handleOnTransportMessage() {}, updateIceRtt() {}, ...overrides.engine,
  };
  const client = new VoipClient({
    onDiagnostic: (d) => diagnostics.push(d),
    _delay: async () => {}, _createRelay: () => relay, _createSignaling: () => signal,
    _createEngine: (cfg) => { callbacks = cfg.callbacks; return engine; },
    _createAudioFeeder: (_rate, _channels, _frames, onChunk, source, opts) => {
      feederOptions = opts; state.source = source; (state.sources ??= []).push(source);
      if (overrides.realFeeder) return new AudioFeeder(_rate, _channels, _frames, onChunk, source, opts);
      return { start() { onChunk(new Float32Array(_frames * _channels).fill(0.25)); }, stop() { state.stopped++; }, bytesProduced: 4, chunksEmitted: 1, underflowChunks: 0, droppedChunks: 0 };
    },
  });
  return { client, sock, state, engine, signal, diagnostics, get callbacks() { return callbacks; }, get feederOptions() { return feederOptions; } };
}

test('ActiveCall end resolves waitForEnd and emits once, even when a listener throws', async () => {
  let ended = 0, engineEnds = 0;
  const call = new ActiveCall('call-id', { endCall() { engineEnds++; }, setMute() {} }, 0, 0);
  call.on('ended', () => { ended++; throw new Error('application handler'); });
  call.end(); call.end(); call._forceEnd('later');
  assert.equal(await call.waitForEnd(), 'hangup');
  assert.equal(engineEnds, 1);
  assert.equal(ended, 1);
  assert.equal(call.ended, true);
});

test('duration and connecting timeouts settle rather than hanging indefinitely', async () => {
  const engine = { endCall() {}, setMute() {} };
  const duration = new ActiveCall('a', engine, 15, 0);
  assert.equal(await duration.waitForEnd(), 'timeout');
  const connecting = new ActiveCall('b', engine, 0, 15);
  assert.equal(await connecting.waitForEnd(), 'connection_timeout');
  const connected = new ActiveCall('c', engine, 0, 30);
  connected._updateState(CallState.Active);
  await delay(55);
  assert.equal(connected.ended, false);
  connected.end();
  assert.equal(await connected.waitForEnd(), 'hangup');
});

test('state events are deduplicated and ignored after end', () => {
  const call = new ActiveCall('id', { endCall() {}, setMute() {} }, 0, 0);
  let rings = 0, connections = 0;
  call.on('ringing', () => rings++); call.on('connected', () => connections++);
  call._updateState(CallState.PreacceptReceived); call._updateState(CallState.PreacceptReceived);
  call._updateState(CallState.Active); call._updateState(CallState.Active);
  call._forceEnd('remote_end'); call._updateState(CallState.Active);
  assert.equal(rings, 1); assert.equal(connections, 1);
});

test('multiple calls work sequentially; listeners, capture resources and socket ownership are cleaned up', async () => {
  const f = setup(); await f.client.connectWithSocket(f.sock);
  assert.equal(f.sock.ws.listenerCount('CB:call'), 1);
  await assert.rejects(new VoipClient().connectWithSocket(f.sock), /already has a VoIP client/);
  const call = await f.client.call('15555550123', { audioSource: '/tmp/authorized.mp3', connectTimeoutMs: 0 });
  f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Active, call_id: call.callId } }));
  assert.equal(call.state, CallState.Active);
  f.callbacks.onAudioCaptureInit({ sampleRate: 16000, channels: 1, framesPerChunk: 320 });
  f.callbacks.onAudioCaptureStart();
  assert.equal(f.state.source, '/tmp/authorized.mp3');
  assert.equal(f.state.sent.length, 1);
  assert.equal(f.client.getStats().audio.bytesProduced, 4);
  call.end();
  assert.equal(await call.waitForEnd(), 'hangup');
  assert.deepEqual(f.state.freed, [16]);
  assert.equal(f.state.stopped, 1);
  assert.equal(f.client.getStats().callActive, false);
  const second = await f.client.call('15555550123', { connectTimeoutMs: 0 });
  assert.equal(f.state.calls.length, 2);
  f.sock.ev.emit('connection.update', { connection: 'close' });
  assert.equal(await second.waitForEnd(), 'disconnect');
  assert.equal(f.state.destroyed, 1);
  assert.equal(f.state.signalDestroyed, 1);
  assert.equal(f.sock.ws.listenerCount('CB:call'), 0);
  assert.equal(f.sock.ws.listenerCount('CB:receipt'), 0);
  assert.equal(f.sock.ev.listenerCount('connection.update'), 0);
  f.client.disconnect();
});

test('simultaneous dial attempts are serialized and disconnect cancels in-flight preparation', async () => {
  let release; const barrier = new Promise((r) => { release = r; });
  const f = setup({ signal: { resolveLid: () => barrier } });
  await f.client.connectWithSocket(f.sock);
  const pending = f.client.call('15555550123');
  await assert.rejects(f.client.call('15555550123'), /already active or being prepared/);
  f.client.disconnect(); release('987654321@lid');
  await assert.rejects(pending, /disconnected/);
  assert.equal(f.state.calls.length, 0);
});

test('start failure clears active call and subsequent attempts are possible', async () => {
  const f = setup({ startError: true }); await f.client.connectWithSocket(f.sock);
  await assert.rejects(f.client.call('15555550123'), /Could not start/);
  assert.equal(f.client.getStats().callActive, false);
  await assert.rejects(f.client.call('15555550123'), /Could not start/);
  assert.equal(f.state.calls.length, 2);
  f.client.disconnect();
});

test('audio failures and completion are surfaced without private URLs', async () => {
  const f = setup(); await f.client.connectWithSocket(f.sock);
  const call = await f.client.call('15555550123', { audioSource: '/private/secret.mp3', connectTimeoutMs: 0 });
  f.callbacks.onAudioCaptureInit({ sampleRate: 16000, channels: 1, framesPerChunk: 320 }); f.callbacks.onAudioCaptureStart();
  f.feederOptions.onError({ code: 'FFMPEG_FAILED' });
  assert.equal(await call.waitForEnd(), 'audio_error');
  assert.ok(f.diagnostics.some((e) => e.code === 'FFMPEG_FAILED'));
  assert.ok(!JSON.stringify(f.diagnostics).includes('secret'));
  f.client.disconnect();
});

test('stale engine callbacks are ignored after disconnect or reconnect', async () => {
  const f = setup(); await f.client.connectWithSocket(f.sock);
  const oldCallbacks = f.callbacks; f.client.disconnect();
  await f.client.connectWithSocket(f.sock);
  const call = await f.client.call('15555550123', { connectTimeoutMs: 0 });
  oldCallbacks.onCallEvent(2, '');
  assert.equal(call.ended, false);
  f.client.disconnect();
});

test('worker callbacks are scoped to their owning engine rather than broadcast between ports', () => {
  const a = new EventEmitter(), b = new EventEmitter(); a.postMessage = b.postMessage = () => {};
  const eventsA = [], eventsB = [];
  new NodeWorkerMessagePort(a, 'a', (name, data) => eventsA.push([name, data]));
  new NodeWorkerMessagePort(b, 'b', (name, data) => eventsB.push([name, data]));
  a.emit('message', { type: 'callback', name: 'onCallEvent', args: { eventType: 16 } });
  b.emit('message', { type: 'callback', name: 'onCallEvent', args: { eventType: 2 } });
  assert.deepEqual(eventsA, [['onCallEvent', { eventType: 16 }]]);
  assert.deepEqual(eventsB, [['onCallEvent', { eventType: 2 }]]);
});

test('signaling restores original auth key setter and reports asynchronous errors safely', { timeout: 4_000 }, async () => {
  const writes = [], events = [];
  const original = async (v) => { writes.push(v); };
  const keys = { set: original, async get() { return {}; } };
  let notify;
  const diagnostic = new Promise((resolve) => { notify = resolve; });
  const bridge = new SignalingBridge({ sock: { authState: { keys } }, onDiagnostic: (d) => { events.push(d); notify(d); } });
  try {
    await bridge.init();
    assert.notEqual(keys.set, original);
    await keys.set({ tctoken: { '123@lid': { token: Buffer.from([1]) } } });
    assert.equal(writes.length, 1);
    bridge.sendSignaling('x', 'x', 'not-valid-binary');
    assert.equal((await diagnostic).code, 'OUTGOING_SIGNALING_FAILED');
  } finally { bridge.destroy(); bridge.destroy(); }
  assert.equal(keys.set, original);
});

test('finite audio does not start or end the call during ringing/connecting', async () => {
  const f = setup(); await f.client.connectWithSocket(f.sock);
  const call = await f.client.call('15555550123', { audioSource: '/owned-song.ogg', connectTimeoutMs: 0, endOnAudioEnd: true });
  f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Calling } }));
  f.callbacks.onAudioCaptureInit({ sampleRate: 16000, channels: 1, framesPerChunk: 320 });
  f.callbacks.onAudioCaptureStart();
  assert.deepEqual(f.state.sources, ['silence']);
  f.feederOptions.onFinished();
  assert.equal(call.ended, false, 'pre-connection silence must not end the call');
  f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.AcceptReceived } }));
  assert.deepEqual(f.state.sources, ['silence']);
  f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Active } }));
  assert.deepEqual(f.state.sources, ['silence', '/owned-song.ogg']);
  f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Active } }));
  assert.equal(f.state.sources.length, 2, 'duplicate Active events must not restart the song');
  f.feederOptions.onFinished();
  assert.equal(await call.waitForEnd(), 'audio_finished');
  f.client.disconnect();
});

test('a throwing prepended user listener cannot prevent call cleanup or later listeners', async () => {
  const f = setup(); await f.client.connectWithSocket(f.sock);
  const call = await f.client.call('15555550123', { connectTimeoutMs: 0 });
  let otherListener = 0;
  call.prependListener('ended', () => { throw new Error('application error'); });
  call.on('ended', () => otherListener++);
  f.callbacks.onAudioCaptureInit({ sampleRate: 16000, channels: 1, framesPerChunk: 320 });
  f.callbacks.onAudioCaptureStart();
  call.end();
  assert.equal(await call.waitForEnd(), 'hangup');
  assert.equal(f.client.getStats().callActive, false);
  assert.deepEqual(f.state.freed, [16]);
  assert.equal(otherListener, 1);
  f.client.disconnect();
});

test('an explicit end reason survives a synchronous end event from the engine', async () => {
  let call;
  const engine = { endCall() { call._forceEnd('remote_end'); }, setMute() {} };
  call = new ActiveCall('synthetic', engine, 0, 0);
  call.end('audio_finished');
  assert.equal(await call.waitForEnd(), 'audio_finished');
});

const ffmpegAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 5000 }).status === 0;
test('real FFmpeg feeds silence before Active, then plays the entire finite source once',
  { skip: ffmpegAvailable ? false : 'requires FFmpeg', timeout: 7_000 }, async () => {
    const f = setup({ realFeeder: true }); await f.client.connectWithSocket(f.sock);
    try {
      const call = await f.client.call('15555550123', {
        audioSource: 'lavfi:sine=frequency=880:sample_rate=16000:duration=0.16',
        durationMs: 0, connectTimeoutMs: 0, endOnAudioEnd: true,
      });
      f.callbacks.onAudioCaptureInit({ sampleRate: 16000, channels: 1, framesPerChunk: 320 });
      f.callbacks.onAudioCaptureStart();
      await delay(700); // longer than the actual source, before acceptance
      assert.deepEqual(f.state.sources, ['silence']);
      assert.equal(call.ended, false);
      assert.ok(f.state.sent.length > 0, 'the stack receives silent capture frames');
      assert.ok(f.state.sent.every(([pcm]) => pcm.every((v) => v === 0)));
      f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Active } }));
      assert.deepEqual(f.state.sources, ['silence', 'lavfi:sine=frequency=880:sample_rate=16000:duration=0.16']);
      assert.equal(await call.waitForEnd(), 'audio_finished');
      const audible = f.state.sent.filter(([pcm]) => pcm.some((v) => Math.abs(v) > 0.01));
      assert.equal(audible.length, 8, 'all 160 ms of decoded audio are emitted');
      assert.deepEqual(f.state.freed, [16]);
    } finally { f.client.disconnect(); }
  });

test('connection timeout stops capture and never starts the finite source',
  { skip: ffmpegAvailable ? false : 'requires FFmpeg', timeout: 5_000 }, async () => {
    const f = setup({ realFeeder: true }); await f.client.connectWithSocket(f.sock);
    try {
      const call = await f.client.call('15555550123', {
        audioSource: 'lavfi:sine=frequency=880:duration=0.16',
        durationMs: 0, connectTimeoutMs: 200, endOnAudioEnd: true,
      });
      f.callbacks.onAudioCaptureInit({ sampleRate: 16000, channels: 1, framesPerChunk: 320 });
      f.callbacks.onAudioCaptureStart();
      assert.equal(await call.waitForEnd(), 'connection_timeout');
      assert.deepEqual(f.state.sources, ['silence']);
      assert.deepEqual(f.state.freed, [16]);
      const sentAtEnd = f.state.sent.length;
      await delay(100);
      assert.equal(f.state.sent.length, sentAtEnd, 'no stale feeder sends after cleanup');
    } finally { f.client.disconnect(); }
  });

test('WASM worker pool bounds are validated before allocating resources', () => {
  for (const size of [0, 3, 21, 1.5, '8']) assert.throws(() => new WasmEngine({ workerPoolSize: size }), /workerPoolSize/);
  assert.doesNotThrow(() => new WasmEngine({ workerPoolSize: 4 }));
  assert.doesNotThrow(() => new WasmEngine({ workerPoolSize: 20 }));
});

test('duplicate capture start and same-format init do not restart the selected song', async () => {
  const f = setup(); await f.client.connectWithSocket(f.sock);
  try {
    const call = await f.client.call('15555550123', { audioSource: '/trusted/song.mp3', durationMs: 0, connectTimeoutMs: 0 });
    f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Active, call_id: call.callId } }));
    const format = { sampleRate: 16000, channels: 1, framesPerChunk: 320 };
    f.callbacks.onAudioCaptureInit(format); f.callbacks.onAudioCaptureStart();
    f.callbacks.onAudioCaptureStart();
    f.callbacks.onAudioCaptureInit(format); f.callbacks.onAudioCaptureStart();
    assert.deepEqual(f.state.sources, ['/trusted/song.mp3'], 'the source is opened once');
    assert.deepEqual(f.state.freed, [], 'the active capture buffer is not reallocated for identical init');
    call.end();
  } finally { f.client.disconnect(); }
});

test('invalid capture format and a rejected WASM audio frame end the call with diagnostics', async () => {
  for (const kind of ['invalid-format', 'sink-failed']) {
    const f = setup(kind === 'sink-failed' ? { engine: { sendAudioData() { return false; } } } : {});
    await f.client.connectWithSocket(f.sock);
    try {
      const call = await f.client.call('15555550123', { audioSource: '/trusted/song.mp3', durationMs: 0, connectTimeoutMs: 0 });
      f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Active } }));
      if (kind === 'invalid-format') f.callbacks.onAudioCaptureInit({ sampleRate: 0, channels: 1, framesPerChunk: 320 });
      else { f.callbacks.onAudioCaptureInit({ sampleRate: 16000, channels: 1, framesPerChunk: 320 }); f.callbacks.onAudioCaptureStart(); }
      assert.equal(call.ended, true);
      assert.equal(await call.waitForEnd(), 'audio_error');
      assert.ok(f.diagnostics.some((event) => event.code === (kind === 'invalid-format' ? 'INVALID_CAPTURE_CONFIG' : 'WASM_CAPTURE_FAILED')));
    } finally { f.client.disconnect(); }
  }
});

test('untrusted telephone strings and overflowing timers fail before recipient lookup', async () => {
  let lookups = 0;
  const f = setup({ signal: { async resolveLid() { lookups++; return '987654321@lid'; } } });
  await f.client.connectWithSocket(f.sock);
  try {
    for (const value of ['call 15555550123 now', '15555550123@example.test', '15555550123\n', '++15555550123']) {
      await assert.rejects(f.client.call(value), TypeError);
    }
    for (const opts of [{ durationMs: 2 ** 31 }, { connectTimeoutMs: 2 ** 31 }, { audioEndGraceMs: -1 }]) {
      await assert.rejects(f.client.call('15555550123', opts), TypeError);
    }
    assert.equal(lookups, 0);
    assert.equal(f.state.calls.length, 0);
  } finally { f.client.disconnect(); }
});

test('finite-source end grace leaves time for the last samples to enter the stack', async () => {
  const f = setup(); await f.client.connectWithSocket(f.sock);
  try {
    const call = await f.client.call('15555550123', { audioSource: '/trusted/song.mp3',
      durationMs: 0, connectTimeoutMs: 0, endOnAudioEnd: true, audioEndGraceMs: 150 });
    f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Active } }));
    f.callbacks.onAudioCaptureInit({ sampleRate: 16000, channels: 1, framesPerChunk: 320 }); f.callbacks.onAudioCaptureStart();
    f.feederOptions.onFinished();
    assert.equal(call.ended, false, 'completion is not the same as immediately ending the call');
    await delay(60); assert.equal(call.ended, false);
    assert.equal(await call.waitForEnd(), 'audio_finished');
    const stats = f.client.getStats();
    assert.equal(stats.audio, null);
    assert.equal(stats.lastAudio?.bytesProduced, 4, 'diagnostic counters survive call cleanup');
  } finally { f.client.disconnect(); }
});

const mp3Fixture = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
  'sine=frequency=510:sample_rate=44100:duration=0.42', '-c:a', 'libmp3lame', '-f', 'mp3', 'pipe:1'],
  { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
const ffprobeAvailable = spawnSync('ffprobe', ['-version'], { stdio: 'ignore', timeout: 5_000 }).status === 0;
const mp3Available = ffmpegAvailable && ffprobeAvailable && mp3Fixture.status === 0;

test('callMp3 preflights real bytes, starts after Active, and resumes without losing or repeating frames',
  { skip: mp3Available ? false : 'requires FFmpeg, libmp3lame and FFprobe', timeout: 10_000 }, async () => {
    const reference = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'pipe',
      '-f', 'mp3', '-i', 'pipe:0', '-map', '0:a:0', '-vn', '-sn', '-dn',
      '-f', 'f32le', '-ac', '1', '-ar', '16000', 'pipe:1'],
      { input: mp3Fixture.stdout, timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
    assert.equal(reference.status, 0, reference.stderr?.toString());
    const f = setup({ realFeeder: true }); await f.client.connectWithSocket(f.sock);
    try {
      const source = Buffer.from(mp3Fixture.stdout);
      const call = await f.client.callMp3('15555550123', { data: source,
        durationMs: 10_000, connectTimeoutMs: 5_000, audioEndGraceMs: 0 });
      source.fill(0); // snapshot must be independent of caller's buffer
      const format = { sampleRate: 16000, channels: 1, framesPerChunk: 320 };
      f.callbacks.onAudioCaptureInit(format); f.callbacks.onAudioCaptureStart();
      await delay(650); // longer than the source; still waiting for Active
      assert.deepEqual(f.state.sources, ['silence']);
      assert.ok(f.state.sent.length > 0 && f.state.sent.every(([frame]) => frame.every(v => v === 0)));
      f.state.sent = [];
      f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Active, call_id: call.callId } }));
      f.callbacks.onAudioCaptureInit(format); f.callbacks.onAudioCaptureStart(); f.callbacks.onAudioCaptureStart();
      assert.deepEqual(f.state.sources, ['silence', 'mp3-buffer']);
      assert.equal(f.feederOptions.inputFormat, 'mp3');
      assert.deepEqual(f.feederOptions.inputBytes, mp3Fixture.stdout);
      for (let n = 0; f.state.sent.length < 3 && n < 150; n++) await delay(10);
      assert.ok(f.state.sent.length >= 3, 'selected PCM reached the synthetic sink');
      f.callbacks.onAudioCaptureStop(); f.callbacks.onAudioCaptureStop();
      const pausedAt = f.state.sent.length;
      await delay(140);
      assert.equal(f.state.sent.length, pausedAt, 'paused capture consumes no selected frames');
      f.callbacks.onAudioCaptureInit(format); f.callbacks.onAudioCaptureStart(); f.callbacks.onAudioCaptureStart();
      assert.equal(await call.waitForEnd(), 'audio_finished');
      const received = Buffer.concat(f.state.sent.map(([frame]) => Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength)));
      const padded = Buffer.concat([reference.stdout, Buffer.alloc((1280 - reference.stdout.length % 1280) % 1280)]);
      assert.deepEqual(received, padded, 'every decoded sample is delivered exactly once, with only final padding');
      assert.equal(f.client.getStats().lastAudio?.underflowChunks, 0);
      assert.equal(f.client.getStats().lastAudio?.droppedChunks, 0);
      assert.deepEqual(f.state.freed, [16, 16]);
      assert.ok(!JSON.stringify(f.client.getStats()).includes('mp3-buffer'));
    } finally { f.client.disconnect(); }
  });

test('callMp3 rejects bad input before recipient lookup and releases preparation on disconnect',
  { skip: mp3Available ? false : 'requires FFmpeg, libmp3lame and FFprobe', timeout: 5_000 }, async () => {
    let lookups = 0;
    const f = setup({ signal: { async resolveLid() { lookups++; return '987654321@lid'; } } });
    await f.client.connectWithSocket(f.sock);
    try {
      await assert.rejects(f.client.callMp3('invalid number', { data: mp3Fixture.stdout }), TypeError);
      await assert.rejects(f.client.callMp3('15555550123', { data: Buffer.from('not mp3') }), { code: 'MP3_INVALID_AUDIO' });
      await assert.rejects(f.client.callMp3('15555550123', { data: mp3Fixture.stdout, durationMs: 0 }), TypeError);
      await assert.rejects(f.client.callMp3('15555550123', { data: mp3Fixture.stdout, connectTimeoutMs: 60_001 }), TypeError);
      await assert.rejects(f.client.callMp3('15555550123', { data: mp3Fixture.stdout, setupTimeoutMs: 0 }), TypeError);
      assert.equal(lookups, 0);
      const pending = f.client.callMp3('15555550123', { data: mp3Fixture.stdout });
      await assert.rejects(f.client.call('15555550123'), /already active or being prepared/);
      f.client.disconnect();
      await assert.rejects(pending, { code: 'MP3_ABORTED' });
      assert.equal(f.state.calls.length, 0);
      assert.equal(lookups, 0);
    } finally { f.client.disconnect(); }
  });

test('mid-song PCM format changes fail closed rather than restarting the source', async () => {
  const f = setup(); await f.client.connectWithSocket(f.sock);
  try {
    const call = await f.client.call('15555550123', { audioSource: '/trusted/song.mp3', durationMs: 0, connectTimeoutMs: 0 });
    f.callbacks.onCallEvent(16, JSON.stringify({ call_info: { call_state: CallState.Active } }));
    f.callbacks.onAudioCaptureInit({ sampleRate: 16000, channels: 1, framesPerChunk: 320 }); f.callbacks.onAudioCaptureStart();
    f.callbacks.onAudioCaptureInit({ sampleRate: 48000, channels: 1, framesPerChunk: 960 });
    assert.equal(await call.waitForEnd(), 'audio_error');
    assert.deepEqual(f.state.sources, ['/trusted/song.mp3']);
    assert.ok(f.diagnostics.some(event => event.code === 'CAPTURE_RECONFIGURED'));
  } finally { f.client.disconnect(); }
});

test('late capture callbacks outside an active call cannot start new feeder processes', async () => {
  const f = setup(); await f.client.connectWithSocket(f.sock);
  try {
    const format = { sampleRate: 16000, channels: 1, framesPerChunk: 320 };
    f.callbacks.onAudioCaptureInit(format); f.callbacks.onAudioCaptureStart();
    assert.equal(f.state.sources, undefined, 'no capture before dialing');
    const call = await f.client.call('15555550123', { durationMs: 0, connectTimeoutMs: 0 });
    f.callbacks.onAudioCaptureInit(format); f.callbacks.onAudioCaptureStart();
    call.end();
    const before = f.state.sources.length;
    f.callbacks.onAudioCaptureInit(format); f.callbacks.onAudioCaptureStart();
    assert.equal(f.state.sources.length, before, 'late callback cannot reopen capture after cleanup');
    assert.deepEqual(f.state.freed, [16]);
  } finally { f.client.disconnect(); }
});

test('recipient preparation timeout releases the call slot and a late lookup cannot dial', async () => {
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  const f = setup({ signal: { resolveLid: () => barrier } });
  await f.client.connectWithSocket(f.sock);
  try {
    await assert.rejects(f.client.call('15555550123', { durationMs: 0, connectTimeoutMs: 0, setupTimeoutMs: 30 }), { code: 'VOIP_SETUP_TIMEOUT' });
    assert.equal(f.state.calls.length, 0);
    f.signal.resolveLid = async () => '987654321@lid';
    const next = await f.client.call('15555550123', { durationMs: 0, connectTimeoutMs: 0, setupTimeoutMs: 1000 });
    assert.equal(f.state.calls.length, 1);
    release('987654321@lid');
    await delay(30);
    assert.equal(f.state.calls.length, 1, 'late resolution of the expired attempt never starts a call');
    next.end();
  } finally { release?.(); f.client.disconnect(); }
});

test('disconnect rejects an unresolved recipient preparation without waiting for the lookup', async () => {
  const f = setup({ signal: { resolveLid: () => new Promise(() => {}) } });
  await f.client.connectWithSocket(f.sock);
  const pending = f.client.call('15555550123', { setupTimeoutMs: 1000 });
  f.client.disconnect();
  await assert.rejects(pending, /disconnected/);
  assert.equal(f.state.calls.length, 0);
});
