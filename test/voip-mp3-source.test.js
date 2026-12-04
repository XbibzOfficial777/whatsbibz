// No network or WhatsApp traffic: DNS and HTTPS are synthetic in this suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { createMp3Policy, downloadMp3, isAllowedPublicIpv4, prepareMp3, MAX_MP3_BYTES } from '../lib/VoIP/mp3-source.js';

const goodHost = 'music.example';
const goodUrl = `https://${goodHost}/song.mp3?token=secret`;
const publicIp = '93.184.216.34';
const resolve4 = async () => [publicIp];
const policy = (extra = {}) => createMp3Policy({ allowedHosts: [goodHost], ...extra });

function mockHttps(spec = {}) {
  const calls = [];
  const request = (url, options, callback) => {
    const req = new EventEmitter();
    req.destroyed = false;
    req.destroy = () => { req.destroyed = true; };
    req.end = () => queueMicrotask(() => {
      if (req.destroyed || spec.hangBeforeHeaders) return;
      const res = new PassThrough();
      res.statusCode = spec.status ?? 200;
      res.headers = spec.headers ?? { 'content-type': 'audio/mpeg' };
      callback(res);
      if (res.destroyed || spec.hangBody) return;
      for (const part of spec.chunks ?? [Buffer.from('mock mp3 data')]) res.write(part);
      if (spec.interrupt) res.destroy(); else res.end();
    });
    calls.push({ url, options, req });
    return req;
  };
  return { calls, request };
}

test('policy accepts exact DNS hosts only and enforces hard resource limits', () => {
  for (const allowedHosts of [['*.example.com'], ['127.0.0.1'], ['example.com:443'], ['host'], ['example.com.'], ['example.com\n'], [null]]) {
    assert.throws(() => createMp3Policy({ allowedHosts }), TypeError);
  }
  for (const options of [{ maxBytes: MAX_MP3_BYTES + 1 }, { maxBytes: 0 }, { downloadTimeoutMs: 0 },
    { probeTimeoutMs: 30_001 }, { ffprobePath: 'x\0y' }]) assert.throws(() => policy(options), TypeError);
  assert.ok(policy({ allowedHosts: ['Music.Example'] }).allowedHosts.has(goodHost));
});

test('only exact HTTPS hosts on port 443 are accepted before DNS or requests', async () => {
  let lookups = 0;
  for (const value of [
    'file:///etc/passwd', 'http://music.example/x', 'https://music.example.evil.test/x',
    'https://user:password@music.example/x', 'https://music.example:444/x',
    'https://music.example/x#fragment', 'https://127.0.0.1/x', 'https://2130706433/x',
    'https://[::1]/x', 'https://music.example/x\n', 'https://music.example/a b',
  ]) {
    const mock = mockHttps();
    await assert.rejects(downloadMp3(value, policy(), { resolve4: async () => { lookups++; return [publicIp]; }, request: mock.request }),
      error => ['MP3_HOST_NOT_ALLOWED', 'MP3_INVALID_URL'].includes(error.code));
    assert.equal(mock.calls.length, 0);
  }
  const empty = mockHttps();
  await assert.rejects(downloadMp3(goodUrl, createMp3Policy(), { resolve4, request: empty.request }), { code: 'MP3_HOST_NOT_ALLOWED' });
  assert.equal(lookups, 0); assert.equal(empty.calls.length, 0);
});

test('private, loopback, link-local, documentation, multicast, mixed and IPv6 DNS answers fail closed', async () => {
  const denied = ['0.1.2.3', '10.0.0.8', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.31.1.1',
    '192.0.0.1', '192.0.2.2', '192.88.99.1', '192.168.1.1', '198.18.1.1', '198.51.100.5',
    '203.0.113.1', '224.0.0.1', '255.255.255.255', '::1', '::ffff:127.0.0.1', '2001:db8::1'];
  for (const ip of denied) {
    assert.equal(isAllowedPublicIpv4(ip), false, ip);
    const mock = mockHttps();
    await assert.rejects(downloadMp3(goodUrl, policy(), { resolve4: async () => [publicIp, ip], request: mock.request }), { code: 'MP3_NONPUBLIC_ADDRESS' });
    assert.equal(mock.calls.length, 0, ip);
  }
  assert.equal(isAllowedPublicIpv4(publicIp), true);
  for (const records of [[], new Array(33).fill(publicIp), null]) {
    await assert.rejects(downloadMp3(goodUrl, policy(), { resolve4: async () => records, request: mockHttps().request }), { code: 'MP3_NONPUBLIC_ADDRESS' });
  }
});

test('validated IPv4 is pinned while TLS keeps the host; redirects are never followed', async () => {
  const mock = mockHttps({ headers: { 'content-type': 'audio/mpeg; charset=binary', 'content-length': '3' }, chunks: [Buffer.from('a'), Buffer.from('bc')] });
  const data = await downloadMp3(goodUrl, policy(), { resolve4, request: mock.request });
  assert.equal(data.toString(), 'abc'); assert.equal(mock.calls.length, 1);
  const { url, options } = mock.calls[0];
  assert.equal(url.hostname, goodHost); assert.equal(options.servername, goodHost); assert.equal(options.family, 4);
  assert.equal(options.agent, false); assert.equal(options.headers['accept-encoding'], 'identity');
  await new Promise((resolve, reject) => options.lookup(goodHost, { all: true }, (error, records) => {
    if (error) return reject(error);
    try { assert.deepEqual(records, [{ address: publicIp, family: 4 }]); resolve(); } catch (e) { reject(e); }
  }));
  await new Promise(resolve => options.lookup('other.example', {}, error => { assert.ok(error); resolve(); }));
  const redirect = mockHttps({ status: 302, headers: { location: 'http://169.254.169.254/' } });
  await assert.rejects(downloadMp3(goodUrl, policy(), { resolve4, request: redirect.request }), { code: 'MP3_REDIRECT_NOT_ALLOWED' });
  assert.equal(redirect.calls.length, 1, 'redirect target is not requested');
});

test('HTTP byte, content, encoding, status and interruption checks fail without exposing the URL', async () => {
  const cases = [
    [{ status: 404 }, 'MP3_HTTP_STATUS'],
    [{ headers: { 'content-length': '11' } }, 'MP3_SOURCE_TOO_LARGE'],
    [{ headers: { 'content-length': '2x' } }, 'MP3_DOWNLOAD_FAILED'],
    [{ headers: { 'content-length': '8' }, chunks: [Buffer.from('x')] }, 'MP3_DOWNLOAD_FAILED'],
    [{ headers: {}, chunks: [Buffer.alloc(6), Buffer.alloc(5)] }, 'MP3_SOURCE_TOO_LARGE'],
    [{ headers: { 'content-type': 'text/html' } }, 'MP3_CONTENT_TYPE'],
    [{ headers: { 'content-encoding': 'gzip' } }, 'MP3_CONTENT_ENCODING'],
    [{ headers: {}, chunks: [] }, 'MP3_DOWNLOAD_FAILED'],
    [{ headers: {}, chunks: [Buffer.from('x')], interrupt: true }, 'MP3_DOWNLOAD_FAILED'],
  ];
  for (const [spec, code] of cases) {
    const mock = mockHttps(spec);
    await assert.rejects(downloadMp3(goodUrl, policy({ maxBytes: 10 }), { resolve4, request: mock.request }), error => {
      assert.equal(error.code, code);
      assert.doesNotMatch(error.message, /secret|music\.example|https/i);
      return true;
    });
    assert.equal(mock.calls.length, 1);
  }
});

test('total download timeout covers DNS and response body; external abort cancels both', async () => {
  const never = () => new Promise(() => {});
  const mock = mockHttps();
  await assert.rejects(downloadMp3(goodUrl, policy({ downloadTimeoutMs: 100 }), { resolve4: never, request: mock.request }), { code: 'MP3_DOWNLOAD_TIMEOUT' });
  assert.equal(mock.calls.length, 0);
  const slow = mockHttps({ hangBody: true });
  await assert.rejects(downloadMp3(goodUrl, policy({ downloadTimeoutMs: 100 }), { resolve4, request: slow.request }), { code: 'MP3_DOWNLOAD_TIMEOUT' });
  assert.equal(slow.calls[0].req.destroyed, true);
  const controller = new AbortController(), waiting = mockHttps({ hangBody: true });
  const pending = downloadMp3(goodUrl, policy(), { resolve4, request: waiting.request, signal: controller.signal });
  await delay(20); controller.abort();
  await assert.rejects(pending, { code: 'MP3_ABORTED' });
  assert.equal(waiting.calls[0].req.destroyed, true);
});

const media = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
  'sine=frequency=530:sample_rate=44100:duration=0.35', '-c:a', 'libmp3lame', '-f', 'mp3', 'pipe:1'],
  { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
const probe = spawnSync('ffprobe', ['-version'], { stdio: 'ignore', timeout: 5_000 });
const capable = media.status === 0 && probe.status === 0;

test('local MP3 bytes are copied, preflighted without file protocols, and malformed media is rejected',
  { skip: capable ? false : 'requires FFmpeg, libmp3lame and FFprobe', timeout: 8_000 }, async () => {
    const input = Buffer.from(media.stdout), original = Buffer.from(input);
    const prepared = await prepareMp3({ data: input }, createMp3Policy());
    input.fill(0);
    assert.deepEqual(prepared, original, 'a caller cannot mutate the prepared snapshot');
    for (const bad of [Buffer.from('not an mp3'), Buffer.from('ID3\0file:///etc/passwd'), Buffer.from('#EXTM3U\nhttp://127.0.0.1/a')]) {
      await assert.rejects(prepareMp3({ data: bad }, createMp3Policy()), { code: 'MP3_INVALID_AUDIO' });
    }
    await assert.rejects(prepareMp3({ data: original }, policy({ maxBytes: 4 })), { code: 'MP3_SOURCE_TOO_LARGE' });
    await assert.rejects(prepareMp3({ data: original }, policy({ ffprobePath: '/not-a-real-ffprobe-secret' })), error => {
      assert.equal(error.code, 'FFPROBE_NOT_FOUND'); assert.doesNotMatch(error.message, /secret/); return true;
    });
    await assert.rejects(prepareMp3({ url: goodUrl, data: original }, policy()), TypeError);
    await assert.rejects(prepareMp3({ data: '/etc/passwd' }, policy()), TypeError);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(prepareMp3({ data: original }, policy(), { signal: controller.signal }), { code: 'MP3_ABORTED' });
  });
