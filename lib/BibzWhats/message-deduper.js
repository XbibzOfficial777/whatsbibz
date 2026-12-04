/** Optional, single-process persistent message deduplication. */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const bounded = (n, min, max, label) => {
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new TypeError(`${label} must be an integer from ${min} to ${max}`);
  return n;
};

/** Hash identifiers, never message text or credentials. This is not encryption. */
export function messageDedupKey(key) {
  if (!key || typeof key.id !== 'string' || !key.id || key.id.length > 512 ||
      typeof key.remoteJid !== 'string' || !key.remoteJid || key.remoteJid.length > 512 ||
      (key.participant != null && (typeof key.participant !== 'string' || key.participant.length > 512))) {
    throw new TypeError('A message key with a bounded id and remoteJid is required');
  }
  return createHash('sha256').update(JSON.stringify([key.remoteJid, key.participant || '', key.id, !!key.fromMe])).digest('hex');
}

/**
 * Durable, atomic JSON file for one process and one instance only. It does not
 * coordinate with other processes. A mark is written before the handler runs;
 * this reduces duplicate work but cannot provide exactly-once delivery.
 */
export async function createFileMessageDeduper({ filePath, ttlMs = 86_400_000, maxEntries = 20_000, clock = Date.now } = {}) {
  if (typeof filePath !== 'string' || !filePath || typeof clock !== 'function') throw new TypeError('filePath and clock are required');
  bounded(ttlMs, 1_000, 30 * 86_400_000, 'ttlMs');
  bounded(maxEntries, 1, 50_000, 'maxEntries');
  const target = path.resolve(filePath);
  const dir = path.dirname(target);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  let entries = new Map();
  try {
    const info = await stat(target);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) throw new Error('Deduplication store is not a bounded regular file');
    const data = await readFile(target);
    if (data.length > MAX_FILE_BYTES) throw new Error('Deduplication store exceeds the size limit');
    const parsed = JSON.parse(data.toString('utf8'));
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.entries) || parsed.entries.length > 50_000) throw new Error('Invalid deduplication store');
    for (const item of parsed.entries) {
      if (!Array.isArray(item) || item.length !== 2 || !/^[a-f0-9]{64}$/.test(item[0]) || !Number.isSafeInteger(item[1])) throw new Error('Invalid deduplication entry');
      entries.set(item[0], item[1]);
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') throw new Error('Cannot read deduplication store; refusing to reset it', { cause: error });
  }
  let chain = Promise.resolve();
  let closed = false;
  const serialize = (work) => {
    const result = chain.then(work);
    chain = result.catch(() => {});
    return result;
  };
  async function persist(next) {
    const temp = path.join(dir, `.bibz-dedup-${randomBytes(12).toString('hex')}.tmp`);
    try {
      await writeFile(temp, JSON.stringify({ version: 1, entries: [...next] }), { mode: 0o600, flag: 'wx' });
      await rename(temp, target);
    } finally { await unlink(temp).catch(() => {}); }
  }
  return {
    /** true means previously seen; false means this key was newly persisted. */
    seenOrRemember(key) {
      const hash = messageDedupKey(key);
      return serialize(async () => {
        if (closed) throw new Error('Deduplicator is closed');
        const now = clock();
        if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid clock value');
        if ((entries.get(hash) || 0) > now) return true;
        if (!Number.isSafeInteger(now + ttlMs)) throw new Error('Clock plus deduplication expiry is out of range');
        const next = new Map(entries);
        for (const [id, expiry] of next) if (expiry <= now) next.delete(id);
        next.delete(hash);
        while (next.size >= maxEntries) next.delete(next.keys().next().value);
        next.set(hash, now + ttlMs);
        await persist(next);
        entries = next;
        return false;
      });
    },
    async close() { await serialize(() => { closed = true; }); },
  };
}
