/** Compact activity counters. The default sink is stderr; no files or raw payloads. */
import { createSafeStreamWriter } from './safe-stream.js';

const FIELDS = Object.freeze(['messages', 'commands', 'warnings', 'errors']);
const LABELS = Object.freeze({ messages: 'message', commands: 'command', warnings: 'warning', errors: 'error' });
const emptyCounts = () => ({ messages: 0, commands: 0, warnings: 0, errors: 0 });
const plus = (a, b) => Math.min(Number.MAX_SAFE_INTEGER, a + b);

/**
 * Aggregate notify deliveries and explicitly reported command/warning/error
 * events. The router and high-level client report their own events; no message,
 * command name, exception, address, key, or media is stored or passed to the
 * stream. Reconnects replace the listener rather than stacking it.
 */
export function createBotActivityLogger({ client, intervalMs = 1000, includeOwn = false, stream = process.stderr } = {}) {
  if (typeof client?.on !== 'function' || typeof client?.off !== 'function') throw new TypeError('An event-emitting client is required');
  if (!Number.isInteger(intervalMs) || intervalMs < 50 || intervalMs > 60_000) throw new TypeError('intervalMs must be 50–60000');
  if (typeof includeOwn !== 'boolean') throw new TypeError('includeOwn must be boolean');
  if (!stream || typeof stream.write !== 'function') throw new TypeError('stream must provide write');

  const totals = emptyCounts(), pending = emptyCounts();
  let socket = null, timer = null, stopped = false, stopping = false, blocked = false, failed = false;
  const clearTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const canDetach = typeof stream.off === 'function' || typeof stream.removeListener === 'function';
  const removeListener = (event, listener) => {
    try {
      if (typeof stream.off === 'function') stream.off(event, listener);
      else stream.removeListener?.(event, listener);
    } catch {}
  };
  const removeDrain = () => removeListener('drain', onDrain);
  const onDrain = () => {
    if (stopped || failed) return;
    blocked = false;
    schedule();
  };
  const onStreamError = () => {
    failed = true; blocked = false; clearTimer(); removeDrain();
  };
  const writer = createSafeStreamWriter(stream, onStreamError);
  const hasPending = () => FIELDS.some((key) => pending[key] !== 0);
  const schedule = () => {
    if (stopped || stopping || failed || blocked || timer || !hasPending()) return;
    timer = setTimeout(() => { timer = null; flush(); }, intervalMs);
    timer.unref?.(); // activity logging must not keep an otherwise idle process alive
  };
  const record = (field, count = 1) => {
    if (stopped || stopping || count <= 0) return;
    totals[field] = plus(totals[field], count);
    pending[field] = plus(pending[field], count);
    schedule();
  };
  function flush() {
    clearTimer();
    if (stopped || failed || blocked || !hasPending()) return false;
    const parts = [];
    for (const field of FIELDS) {
      if (pending[field]) parts.push(`${LABELS[field]}=${pending[field]}`);
      pending[field] = 0;
    }
    try {
      // write(false) still accepts this line. Wait for drain before writing
      // again; only numeric counters accumulate while a terminal is blocked.
      const accepted = writer.write(`[WhatsBibz] ${parts.join(' ')}\n`);
      if (accepted === false && !stopped && !failed) {
        blocked = true;
        if (!stopping && canDetach && typeof stream.once === 'function') stream.once('drain', onDrain);
      }
      return true;
    } catch {
      onStreamError();
      return false;
    }
  }
  const onMessages = (update) => {
    try {
      if (stopped || update?.type !== 'notify' || !Array.isArray(update.messages)) return;
      let count = 0;
      for (const message of update.messages) {
        if (message && typeof message === 'object' && (includeOwn || message.key?.fromMe !== true)) count++;
      }
      if (count) record('messages', count);
    } catch { record('errors'); }
  };
  const attach = (next) => {
    if (stopped || typeof next?.ev?.on !== 'function' || typeof next.ev.off !== 'function' || next === socket) return;
    socket?.ev?.off('messages.upsert', onMessages);
    socket = next;
    socket.ev.on('messages.upsert', onMessages);
  };
  try {
    client.on('socket', attach);
    attach(client.sock);
  } catch (error) {
    try { client.off('socket', attach); } catch {}
    writer.close();
    throw error;
  }

  return {
    recordCommand() { record('commands'); },
    recordWarning() { record('warnings'); },
    recordError() { record('errors'); },
    flush,
    getSnapshot() { return { ...totals, pending: { ...pending }, blocked, failed, stopped }; },
    stop() {
      if (stopped || stopping) return;
      stopping = true;
      clearTimer();
      if (!blocked && !failed) flush();
      stopped = true;
      client.off('socket', attach);
      socket?.ev?.off('messages.upsert', onMessages);
      socket = null;
      removeDrain();
      writer.close();
    },
  };
}
