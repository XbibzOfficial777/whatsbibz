/** Internal bounded MP3 preparation for callMp3. Does not access local paths. */
import { spawn } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

export const MAX_MP3_BYTES = 20 * 1024 * 1024;
const IPV4_BLOCKS = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];
const nonPublic = new BlockList();
for (const [address, prefix] of IPV4_BLOCKS) nonPublic.addSubnet(address, prefix, 'ipv4');
const err = (code, message) => Object.assign(new Error(message), { code });

// IPv6-only hosts are deliberately unsupported: simply accepting 2000::/3 is
// insufficient (e.g. documentation and transition networks). Pin one vetted
// IPv4 answer and reject the entire answer set if any entry is non-public.
export const isAllowedPublicIpv4 = (address) =>
  typeof address === 'string' && isIP(address) === 4 && !nonPublic.check(address, 'ipv4');

function normalizeHost(value) {
  if (typeof value !== 'string' || value.length > 253 || value !== value.trim()) throw new TypeError('Invalid MP3 host allow-list');
  const host = value.toLowerCase();
  const labels = host.split('.');
  if (labels.length < 2 || isIP(host) || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new TypeError('MP3 hosts must be exact DNS names without ports or wildcards');
  }
  return host;
}

export function createMp3Policy({ allowedHosts = [], maxBytes = MAX_MP3_BYTES,
  downloadTimeoutMs = 15_000, probeTimeoutMs = 10_000, ffprobePath = 'ffprobe' } = {}) {
  if (!Array.isArray(allowedHosts) || allowedHosts.length > 32 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_MP3_BYTES ||
      !Number.isSafeInteger(downloadTimeoutMs) || downloadTimeoutMs < 100 || downloadTimeoutMs > 60_000 ||
      !Number.isSafeInteger(probeTimeoutMs) || probeTimeoutMs < 100 || probeTimeoutMs > 30_000 ||
      typeof ffprobePath !== 'string' || !ffprobePath || ffprobePath.length > 4096 || ffprobePath.includes('\0')) {
    throw new TypeError('Invalid MP3 source policy');
  }
  return Object.freeze({ allowedHosts: new Set(allowedHosts.map(normalizeHost)), maxBytes,
    downloadTimeoutMs, probeTimeoutMs, ffprobePath });
}

function parseUrl(value, policy) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 2048 || /[\x00-\x20\x7f]/.test(value)) {
    throw err('MP3_INVALID_URL', 'Invalid MP3 URL');
  }
  let url;
  try { url = new URL(value); } catch { throw err('MP3_INVALID_URL', 'Invalid MP3 URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      isIP(url.hostname) || !policy.allowedHosts.has(url.hostname)) {
    throw err('MP3_HOST_NOT_ALLOWED', 'MP3 URL must use an explicitly allowed HTTPS host on port 443');
  }
  return url;
}

function waitOrAbort(promise, signal) {
  if (signal.aborted) return Promise.reject(err('MP3_ABORTED', 'MP3 preparation aborted'));
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(err('MP3_ABORTED', 'MP3 preparation aborted')); };
    const cleanup = () => signal.removeEventListener('abort', abort);
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
  });
}

function requestBody(url, address, policy, signal, request) {
  return new Promise((resolve, reject) => {
    let req, response, settled = false, received = 0, declared = null;
    const pieces = [];
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', aborted);
      if (error) {
        try { response?.destroy(); } catch {}
        try { req?.destroy(); } catch {}
        reject(error);
      } else resolve(value);
    };
    const aborted = () => finish(err('MP3_ABORTED', 'MP3 preparation aborted'));
    if (signal.aborted) { aborted(); return; }
    signal.addEventListener('abort', aborted, { once: true });
    try {
      req = request(url, {
        method: 'GET', agent: false, family: 4, autoSelectFamily: false,
        servername: url.hostname,
        // No second DNS resolution and no pooled socket: defend against DNS
        // rebinding while retaining the original hostname for TLS validation.
        lookup: (hostname, options, callback) => {
          if (hostname.toLowerCase() !== url.hostname) return callback(new Error('Unexpected host'));
          if (typeof options === 'object' && options.all) return callback(null, [{ address, family: 4 }]);
          return callback(null, address, 4);
        },
        headers: { accept: 'audio/mpeg, audio/mp3, application/octet-stream', 'accept-encoding': 'identity' },
      }, (res) => {
        response = res;
        // Register error handlers before a validation error destroys the stream.
        res.on('error', () => finish(err('MP3_DOWNLOAD_FAILED', 'MP3 download failed')));
        res.on('aborted', () => finish(err('MP3_DOWNLOAD_FAILED', 'MP3 download was interrupted')));
        if (res.statusCode >= 300 && res.statusCode <= 399) return finish(err('MP3_REDIRECT_NOT_ALLOWED', 'MP3 redirects are not followed'));
        if (res.statusCode !== 200) return finish(err('MP3_HTTP_STATUS', 'MP3 server returned an unexpected status'));
        const length = res.headers?.['content-length'];
        if (length != null) {
          if (typeof length !== 'string' || !/^\d{1,12}$/.test(length)) return finish(err('MP3_DOWNLOAD_FAILED', 'Invalid MP3 content length'));
          declared = Number(length);
          if (declared > policy.maxBytes) return finish(err('MP3_SOURCE_TOO_LARGE', 'MP3 exceeds the byte limit'));
        }
        const encoding = res.headers?.['content-encoding'];
        if (encoding != null && (typeof encoding !== 'string' || encoding.toLowerCase().trim() !== 'identity')) {
          return finish(err('MP3_CONTENT_ENCODING', 'Compressed HTTP responses are not accepted'));
        }
        const mime = res.headers?.['content-type'];
        if (mime != null && (typeof mime !== 'string' || !new Set([
          'audio/mpeg', 'audio/mp3', 'audio/x-mpeg', 'audio/x-mp3', 'application/octet-stream',
        ]).has(mime.split(';', 1)[0].trim().toLowerCase()))) {
          return finish(err('MP3_CONTENT_TYPE', 'Unsupported MP3 content type'));
        }
        res.on('data', (chunk) => {
          if (settled) return;
          const part = Buffer.from(chunk);
          received += part.length;
          if (received > policy.maxBytes) return finish(err('MP3_SOURCE_TOO_LARGE', 'MP3 exceeds the byte limit'));
          pieces.push(part);
        });
        res.on('end', () => {
          if (settled) return;
          if (!received || (declared != null && declared !== received)) return finish(err('MP3_DOWNLOAD_FAILED', 'MP3 download was empty or incomplete'));
          finish(null, Buffer.concat(pieces, received));
        });
        res.on('close', () => { if (!settled) finish(err('MP3_DOWNLOAD_FAILED', 'MP3 download was interrupted')); });
      });
      req.on('error', () => finish(err('MP3_DOWNLOAD_FAILED', 'MP3 download failed')));
      req.end();
    } catch { finish(err('MP3_DOWNLOAD_FAILED', 'MP3 download failed')); }
  });
}

/** Download only an allow-listed HTTPS URL; no redirects, cookies or local paths. */
export async function downloadMp3(value, policy, { signal, resolve4, request = httpsRequest } = {}) {
  const url = parseUrl(value, policy);
  const controller = new AbortController();
  const outerAbort = () => controller.abort('aborted');
  if (signal?.aborted) outerAbort();
  else signal?.addEventListener('abort', outerAbort, { once: true });
  const timer = setTimeout(() => controller.abort('timeout'), policy.downloadTimeoutMs);
  const resolver = resolve4 ? null : new Resolver();
  const cancelDns = () => { try { resolver?.cancel(); } catch {} };
  controller.signal.addEventListener('abort', cancelDns, { once: true });
  try {
    if (controller.signal.aborted) throw err('MP3_ABORTED', 'MP3 preparation aborted');
    const lookup = resolve4 ?? ((name) => resolver.resolve4(name));
    const addresses = await waitOrAbort(lookup(url.hostname), controller.signal);
    if (!Array.isArray(addresses) || !addresses.length || addresses.length > 32 || !addresses.every(isAllowedPublicIpv4)) {
      throw err('MP3_NONPUBLIC_ADDRESS', 'MP3 host did not resolve exclusively to allowed public IPv4 addresses');
    }
    return await requestBody(url, addresses[0], policy, controller.signal, request);
  } catch (error) {
    if (controller.signal.aborted) {
      throw controller.signal.reason === 'timeout'
        ? err('MP3_DOWNLOAD_TIMEOUT', 'MP3 download timed out')
        : err('MP3_ABORTED', 'MP3 preparation aborted');
    }
    if (typeof error?.code === 'string' && error.code.startsWith('MP3_')) throw error;
    throw err('MP3_DOWNLOAD_FAILED', 'MP3 download failed');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', outerAbort);
    controller.signal.removeEventListener('abort', cancelDns);
    cancelDns();
  }
}

/** Verify the initial MP3 stream with FFprobe, via stdin and no file/network protocols. */
export async function probeMp3(data, policy, signal) {
  if (signal?.aborted) throw err('MP3_ABORTED', 'MP3 preparation aborted');
  return new Promise((resolve, reject) => {
    let child, settled = false, outputSize = 0;
    const output = [];
    const abort = () => finish(err('MP3_ABORTED', 'MP3 preparation aborted'));
    let timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) {
        try { child?.stdin?.destroy(); } catch {}
        try { child?.kill('SIGKILL'); } catch {}
        reject(error);
      } else resolve(value);
    };
    try {
      child = spawn(policy.ffprobePath, [
        '-hide_banner', '-v', 'error', '-max_alloc', '67108864',
        '-protocol_whitelist', 'pipe', '-f', 'mp3', '-i', 'pipe:0',
        '-select_streams', 'a:0', '-show_entries', 'stream=codec_name,codec_type,sample_rate,channels', '-of', 'json',
      ], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      timer = setTimeout(() => finish(err('FFPROBE_TIMEOUT', 'MP3 validation timed out')), policy.probeTimeoutMs);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      child.stdin.on('error', () => {}); // FFprobe may stop reading early; EPIPE is expected.
      child.stdout.on('data', part => {
        outputSize += part.length;
        if (outputSize > 16 * 1024) finish(err('MP3_INVALID_AUDIO', 'Invalid MP3 audio'));
        else output.push(part);
      });
      child.stderr.resume(); // Never expose input bytes, paths, tokens or diagnostic payloads.
      child.once('error', e => finish(err(e?.code === 'ENOENT' ? 'FFPROBE_NOT_FOUND' : 'FFPROBE_FAILED', 'Cannot validate MP3 audio')));
      child.once('close', code => {
        if (settled) return;
        if (code !== 0) return finish(err('MP3_INVALID_AUDIO', 'Invalid MP3 audio'));
        let stream;
        try { stream = JSON.parse(Buffer.concat(output).toString('utf8')).streams?.[0]; } catch {}
        const rate = Number(stream?.sample_rate);
        if (stream?.codec_name !== 'mp3' || stream?.codec_type !== 'audio' ||
            !Number.isInteger(rate) || rate < 8000 || rate > 48000 || ![1, 2].includes(stream.channels)) {
          return finish(err('MP3_INVALID_AUDIO', 'Invalid or unsupported MP3 stream'));
        }
        finish(null, { sampleRate: rate, channels: stream.channels });
      });
      child.stdin.end(data);
    } catch { finish(err('FFPROBE_FAILED', 'Cannot validate MP3 audio')); }
  });
}

export async function prepareMp3({ url, data }, policy, { signal, resolve4, request } = {}) {
  if ((url == null) === (data == null)) throw new TypeError('Provide exactly one MP3 URL or byte buffer');
  let snapshot;
  if (url != null) snapshot = await downloadMp3(url, policy, { signal, resolve4, request });
  else {
    if (!(data instanceof Uint8Array) || !data.byteLength) throw new TypeError('MP3 data must be a nonempty byte buffer');
    if (data.byteLength > policy.maxBytes) throw err('MP3_SOURCE_TOO_LARGE', 'MP3 exceeds the byte limit');
    snapshot = Buffer.from(data); // snapshot: later caller mutations cannot change the recording
  }
  await probeMp3(snapshot, policy, signal);
  return snapshot;
}
