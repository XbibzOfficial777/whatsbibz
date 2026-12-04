/** An explicitly created, bounded in-memory sending queue. */
const integer = (value, min, max, name) => {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new TypeError(`${name} must be an integer from ${min} to ${max}`);
  return value;
};
const queueError = (code, message) => Object.assign(new Error(message), { code });
function statusOf(error) {
  try {
    const statuses = [];
    for (const raw of [error?.output?.statusCode, error?.statusCode, error?.status]) {
      if (raw == null) continue;
      const status = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
      if (!Number.isInteger(status)) return 0;
      statuses.push(status);
    }
    return statuses.length && statuses.every((status) => status === statuses[0]) ? statuses[0] : 0;
  } catch { return 0; }
}
function retryAfterMs(error) {
  // Invalid or inaccessible pacing data fails closed rather than shortening a
  // server-requested delay. Honor the longest delay across every source.
  const parse = (value, scale, allowDate) => {
    if (value == null) return 0;
    if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !value.trim())) return Infinity;
    const n = Number(value);
    if (!Number.isNaN(n)) return n >= 0 ? Math.ceil(n * scale) : Infinity;
    if (allowDate && typeof value === 'string') {
      // Date.parse accepts malformed strings such as '1, 2' and normalizes
      // impossible dates. Only accept the canonical HTTP-date form; otherwise
      // do not automatically retry, even for obsolete date representations.
      const text = value.trim();
      const at = Date.parse(text);
      if (Number.isFinite(at) && new Date(at).toUTCString() === text) return Math.max(0, at - Date.now());
    }
    return Infinity;
  };
  const headerDelay = (headers) => {
    if (headers == null) return 0;
    if (typeof headers !== 'object' && typeof headers !== 'function') return Infinity;
    let longest = 0;
    const add = (value, name) => {
      if (typeof name === 'string' && name.toLowerCase() === 'retry-after') longest = Math.max(longest, parse(value, 1000, true));
    };
    // Support objects, Fetch Headers, Maps and both common array forms without
    // ignoring case or contradictory values. Bad representations fail closed.
    if (Array.isArray(headers)) {
      if (headers.every((pair) => Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string')) {
        for (const [name, value] of headers) add(value, name);
      } else {
        if (headers.length % 2) return Infinity;
        for (let index = 0; index < headers.length; index += 2) {
          if (typeof headers[index] !== 'string') return Infinity;
          add(headers[index + 1], headers[index]);
        }
      }
    } else if (typeof headers.forEach === 'function') headers.forEach(add);
    else if (typeof headers.get === 'function') add(headers.get('retry-after'), 'retry-after');
    for (const name of Object.keys(headers)) if (name.toLowerCase() === 'retry-after') add(headers[name], name);
    return longest;
  };
  try {
    const direct = parse(error?.retryAfterMs, 1, false);
    return Math.max(direct, headerDelay(error?.output?.headers), headerDelay(error?.headers));
  } catch { return Infinity; }
}

/**
 * Serial FIFO with bounded capacity and per-chat/global pacing. A 429 response
 * alone is retried; ambiguous transport errors are never retried automatically.
 * It is not durable, and cannot guarantee exactly-once message delivery.
 */
export function createSendQueue({ getSocket, maxPending = 100, intervalMs = 500, perChatIntervalMs = 1000,
  maxAttempts = 3, retryBaseMs = 2000, retryMaxMs = 60_000 } = {}) {
  if (typeof getSocket !== 'function') throw new TypeError('getSocket must be a function');
  integer(maxPending, 1, 10_000, 'maxPending');
  integer(intervalMs, 0, 60_000, 'intervalMs');
  integer(perChatIntervalMs, 0, 60_000, 'perChatIntervalMs');
  integer(maxAttempts, 1, 5, 'maxAttempts');
  integer(retryBaseMs, 0, 300_000, 'retryBaseMs');
  integer(retryMaxMs, 0, 300_000, 'retryMaxMs');
  if (retryBaseMs > retryMaxMs) throw new TypeError('retryBaseMs cannot exceed retryMaxMs');
  const pending = [];
  const lastByChat = new Map();
  const totals = { sent: 0, failed: 0, retried: 0 };
  let lastGlobal = 0, active = null, timer = null, paused = false, closed = false;
  let closeResolve;
  const closeDone = new Promise((resolve) => { closeResolve = resolve; });

  const completeClose = () => { if (closed && !active) closeResolve(); };
  function pump() {
    if (closed || paused || active || timer || !pending.length) { completeClose(); return; }
    const item = pending[0];
    const now = Date.now();
    const wait = Math.max(0, lastGlobal + intervalMs - now, (lastByChat.get(item.jid) || 0) + perChatIntervalMs - now, item.retryAt - now);
    if (wait > 0) { timer = setTimeout(() => { timer = null; pump(); }, wait); return; }
    active = pending.shift();
    const started = Date.now();
    lastGlobal = started;
    // Refresh insertion order so eviction removes the least recently used chat.
    lastByChat.delete(active.jid);
    lastByChat.set(active.jid, started);
    // Bound pacing metadata as well as queued work; never store message bodies here.
    if (lastByChat.size > 10_000) lastByChat.delete(lastByChat.keys().next().value);
    const job = active;
    job.attempt++;
    void Promise.resolve().then(() => {
      const sock = getSocket();
      if (!sock?.sendMessage || sock.ws?.isOpen === false) throw queueError('SOCKET_UNAVAILABLE', 'No open socket is available');
      return sock.sendMessage(job.jid, job.content, job.options);
    }).then((result) => {
      totals.sent++;
      job.resolve(result);
    }, (error) => {
      const delay = Math.max(retryAfterMs(error), Math.min(retryMaxMs, retryBaseMs * 2 ** (job.attempt - 1)));
      if (!closed && statusOf(error) === 429 && job.attempt < maxAttempts && delay <= retryMaxMs) {
        job.retryAt = Date.now() + delay;
        totals.retried++;
        pending.unshift(job);
      } else { totals.failed++; job.reject(error); }
    }).finally(() => {
      active = null;
      completeClose();
      pump();
    });
  }
  return {
    send(jid, content, options) {
      if (closed) return Promise.reject(queueError('QUEUE_CLOSED', 'The queue is closed'));
      if (typeof jid !== 'string' || !jid || jid.length > 512 || !content || typeof content !== 'object') return Promise.reject(new TypeError('A bounded jid and message content are required'));
      if (pending.length + (active ? 1 : 0) >= maxPending) return Promise.reject(queueError('QUEUE_FULL', 'The queue is full'));
      return new Promise((resolve, reject) => {
        pending.push({ jid, content, options, resolve, reject, attempt: 0, retryAt: 0 });
        pump();
      });
    },
    pause() { paused = true; if (timer) clearTimeout(timer); timer = null; },
    resume() { if (!closed) { paused = false; pump(); } },
    getStats() { return { pending: pending.length, active: active ? 1 : 0, paused, closed, ...totals }; },
    close() {
      if (!closed) {
        closed = true;
        if (timer) clearTimeout(timer);
        timer = null;
        for (const item of pending.splice(0)) { totals.failed++; item.reject(queueError('QUEUE_CLOSED', 'The queue was closed before sending')); }
        completeClose();
      }
      return closeDone;
    },
  };
}
