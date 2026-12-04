// Internal helper for small diagnostic writes. Standard Node Writable streams
// can report errors asynchronously *after* write() returns. Keep one temporary
// error listener until in-flight write callbacks finish, even during shutdown.
import { Writable } from 'node:stream';

export function createSafeStreamWriter(stream, onFailure = () => {}) {
  const standard = stream instanceof Writable;
  const canDetach = typeof stream?.off === 'function' || typeof stream?.removeListener === 'function';
  let pending = 0, closed = false, failed = false, errorPending = false, cleanupScheduled = false;
  const removeError = () => {
    try {
      if (typeof stream.off === 'function') stream.off('error', onError);
      else stream.removeListener?.('error', onError);
    } catch {}
  };
  const cleanup = () => { if (closed && pending === 0 && !errorPending) removeError(); };
  const deferCleanup = () => {
    errorPending = true;
    if (cleanupScheduled) return;
    cleanupScheduled = true;
    const immediate = setImmediate(() => {
      cleanupScheduled = false; errorPending = false; cleanup();
    });
    immediate.unref?.();
  };
  const fail = () => {
    failed = true;
    try { onFailure(); } catch {}
  };
  const onError = () => { fail(); deferCleanup(); };
  const onWrite = (error) => {
    pending--;
    // Writable invokes a failed write callback before emitting 'error'; defer
    // detaching our listener until after that event can be delivered.
    if (error) { fail(); deferCleanup(); }
    else cleanup();
  };
  try { if (canDetach) stream.on?.('error', onError); } catch {}
  return {
    get failed() { return failed; },
    write(chunk) {
      if (closed || failed) return false;
      let callbackDone = false;
      if (standard) pending++;
      const callback = (error) => {
        if (callbackDone) return;
        callbackDone = true;
        onWrite(error);
      };
      try { return standard ? stream.write(chunk, callback) : stream.write(chunk); }
      catch (error) {
        if (standard && !callbackDone) { callbackDone = true; pending--; }
        fail(); deferCleanup();
        throw error;
      }
    },
    close() { if (closed) return; closed = true; cleanup(); },
  };
}
