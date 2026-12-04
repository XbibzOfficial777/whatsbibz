// Optional command example for the development checkout. It is not enabled by
// the starter or included in the npm tarball; copy/adapt it explicitly.
// Only an owner may select preconfigured recipient/song aliases. No phone
// number or URL supplied in a chat message is used as a target or source.
import { isIP } from 'node:net';
import { VoipClient } from '../lib/index.js';

const validHost = value => {
  if (typeof value !== 'string' || !value || value.length > 253 || value !== value.trim() || isIP(value)) return false;
  const labels = value.toLowerCase().split('.');
  return labels.length >= 2 && labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
};
const aliasPattern = /^[a-z0-9_-]{1,32}$/;
const entries = (value, kind) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`Configure ${kind} aliases explicitly`);
  const pairs = Object.entries(value);
  if (!pairs.length || pairs.length > 100 || pairs.some(([key, item]) => !aliasPattern.test(key) || typeof item !== 'string' || !item)) {
    throw new TypeError(`Invalid ${kind} aliases`);
  }
  return new Map(pairs);
};

/**
 * Register an opt-in, owner-only .callmp3 <recipient-alias> <song-alias>.
 * The operator must obtain the recipient's consent independently and protect
 * the owner/chat allow-lists in the command router. No automatic retries.
 */
export function registerCallMp3(router, { songs, recipients, allowedHosts, bridgeInitTimeoutMs = 60_000,
  createVoip = opts => new VoipClient(opts) } = {}) {
  if (typeof router?.command !== 'function' || typeof createVoip !== 'function' ||
      !Number.isSafeInteger(bridgeInitTimeoutMs) || bridgeInitTimeoutMs < 100 || bridgeInitTimeoutMs > 120_000 ||
      !Array.isArray(allowedHosts) || !allowedHosts.length || allowedHosts.length > 32 ||
      allowedHosts.some(host => !validHost(host))) {
    throw new TypeError('Configure a command router and exact MP3 host allow-list');
  }
  const hostList = [...new Set(allowedHosts.map(host => host.toLowerCase()))];
  const hostSet = new Set(hostList);
  const songMap = entries(songs, 'song'), recipientMap = entries(recipients, 'recipient');
  for (const url of songMap.values()) {
    let parsed;
    try { parsed = new URL(url); } catch { throw new TypeError('Invalid configured song URL'); }
    if (/[\x00-\x20\x7f]/.test(url) || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.hash || !hostSet.has(parsed.hostname)) {
      throw new TypeError('Configured songs must use an allow-listed HTTPS host');
    }
  }
  for (const phone of recipientMap.values()) {
    if (phone.length > 64 || /[\x00-\x1f\x7f]/.test(phone) || !/^\+?\d[\d ()-]*$/.test(phone.trim()) ||
        !/^\d{8,15}$/.test(phone.trim().replace(/[+ ()-]/g, ''))) throw new TypeError('Invalid configured recipient number');
  }
  let stopped = false, busy = false, current = null, initAbort = null;
  const replySafely = async (reply, text) => { try { await reply(text); } catch {} };
  const waitForBridge = async (promise, signal) => {
    let timer, abort;
    try {
      return await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Bridge initialization timed out')), bridgeInitTimeoutMs);
        abort = () => reject(new Error('Command stopped'));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      })]);
    } finally { clearTimeout(timer); signal.removeEventListener('abort', abort); }
  };
  router.command('callmp3', async ({ args, sock, reply }) => {
    if (stopped) return;
    if (args.length !== 2 || !recipientMap.has(args[0]) || !songMap.has(args[1])) {
      await replySafely(reply, 'Gunakan .callmp3 <alias-penerima> <alias-lagu> yang telah dikonfigurasi.');
      return;
    }
    if (busy) { await replySafely(reply, 'Masih ada panggilan yang sedang disiapkan atau berjalan.'); return; }
    busy = true;
    let voip, call;
    try {
      voip = createVoip({ mp3AllowedHosts: hostList });
      current = voip;
      const controller = new AbortController();
      initAbort = controller;
      try { await waitForBridge(voip.connectWithSocket(sock), controller.signal); }
      finally { if (initAbort === controller) initAbort = null; }
      if (stopped) { voip.disconnect(); return; }
      call = await voip.callMp3(recipientMap.get(args[0]), {
        url: songMap.get(args[1]), connectTimeoutMs: 45_000, durationMs: 360_000,
      });
      if (stopped) { call.end('shutdown'); voip.disconnect(); return; }
    } catch {
      try { voip?.disconnect(); } catch {}
      if (current === voip) current = null;
      busy = false;
      if (!stopped) await replySafely(reply, 'Panggilan gagal disiapkan; periksa konfigurasi secara privat.');
      return;
    }
    const release = () => {
      try { voip.disconnect(); } catch {}
      if (current === voip) { current = null; busy = false; }
    };
    // Do not block the router for the duration of a song. Completion, a remote
    // hangup, or disconnect releases the bridge; no follow-up call or message.
    void call.waitForEnd().then(release, release);
    await replySafely(reply, 'Satu upaya panggilan dimulai. Status aktif bukan bukti audio terdengar.');
  }, { permission: 'owner' });
  return {
    stop() {
      stopped = true;
      initAbort?.abort();
      initAbort = null;
      try { current?.disconnect(); } catch {}
      current = null;
      busy = false;
    },
  };
}
