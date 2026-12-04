/** Local, opt-in health/VoIP summaries. No HTTP endpoint is started. */
const safeNumber = (value) => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const codeOf = (error) => {
  const code = Number(error?.output?.statusCode ?? error?.statusCode ?? error?.status);
  return Number.isInteger(code) && code >= 100 && code <= 599 ? code : null;
};

export function createBotDiagnostics({ client, queue } = {}) {
  if (!client?.on || !client?.off) throw new TypeError('An event-emitting client is required');
  let socket = null, stopped = false;
  let state = client.isConnected?.() ? 'connected' : 'connecting';
  let sockets = 0, opens = 0, closes = 0, reconnects = 0, lastDisconnectCode = null;
  const onUpdate = (update) => {
    if (update?.connection === 'open') { state = 'connected'; opens++; }
    else if (update?.connection === 'close') { state = 'disconnected'; closes++; lastDisconnectCode = codeOf(update.lastDisconnect?.error); }
  };
  const onSocket = (next) => {
    if (stopped || !next?.ev?.on || !next.ev.off || next === socket) return;
    socket?.ev?.off('connection.update', onUpdate);
    socket = next; sockets++; state = 'connecting';
    socket.ev.on('connection.update', onUpdate);
  };
  const onReconnect = () => { state = 'reconnecting'; reconnects++; };
  const onGiveUp = () => { state = 'stopped'; };
  client.on('socket', onSocket);
  client.on('reconnecting', onReconnect);
  client.on('give-up', onGiveUp);
  onSocket(client.sock);
  if (client.isConnected?.()) state = 'connected';
  return {
    getSnapshot() {
      const q = queue?.getStats?.();
      return { state, sockets, opens, closes, reconnects, lastDisconnectCode,
        queue: q ? { pending: safeNumber(q.pending), active: safeNumber(q.active), paused: !!q.paused,
          sent: safeNumber(q.sent), failed: safeNumber(q.failed), retried: safeNumber(q.retried) } : null };
    },
    stop() {
      if (stopped) return;
      stopped = true;
      client.off('socket', onSocket); client.off('reconnecting', onReconnect); client.off('give-up', onGiveUp);
      socket?.ev?.off('connection.update', onUpdate);
      socket = null;
    },
  };
}

const COMPONENTS = new Set(['call', 'relay', 'audio', 'wasm', 'signaling', 'voip']);
const CODES = new Set(['ICE_FAILED', 'CONNECT_TIMEOUT', 'CONNECTION_TIMEOUT', 'CHANNEL_OPEN', 'CHANNEL_CLOSED', 'CHANNEL_ERROR',
  'ICE_RESTART', 'TRY_ALTERNATE_SAME_RELAY_PORT', 'READY', 'READY_TIMEOUT_ASSUMED', 'CLOSE_FAILED', 'INVALID_RELAY_LIST',
  'INVALID_STATE_EVENT', 'INVALID_CAPTURE_CONFIG', 'CAPTURE_ALLOCATION_FAILED', 'FEEDER_START_FAILED', 'FFMPEG_FAILED',
  'SOURCE_FINISHED', 'NETWORK_MEDIUM_FAILED', 'INCOMING_SIGNALING_FAILED', 'OUTGOING_SIGNALING_FAILED', 'SIGNALING_RECEIPT_FAILED']);
const RELAY_FIELDS = ['sentPackets', 'receivedPackets', 'droppedPackets', 'sentBytes', 'receivedBytes', 'connectionAttempts', 'connectionFailures',
  'openConnections', 'connectingConnections', 'failedConnections', 'bufferedPackets', 'relayCandidates'];
const AUDIO_FIELDS = ['bytesProduced', 'chunksEmitted', 'underflowChunks', 'droppedChunks'];
const numericFields = (data, names) => data ? Object.fromEntries(names.map((name) => [name, safeNumber(data[name])])) : null;

/** Connect record() to VoipClient.onDiagnostic; observeCall() adds call phases. */
export function createCallDiagnostics({ voip, maxEvents = 30 } = {}) {
  if (!Number.isInteger(maxEvents) || maxEvents < 1 || maxEvents > 200) throw new TypeError('maxEvents must be 1–200');
  let client = voip || null, call = null, phase = 'idle', stopped = false;
  const events = [];
  const push = (event) => { events.push(event); if (events.length > maxEvents) events.shift(); };
  const onRinging = () => { phase = 'ringing'; };
  const onConnected = () => { phase = 'connected'; };
  const onEnded = () => { phase = 'ended'; };
  const detach = () => { if (call) { call.off('ringing', onRinging); call.off('connected', onConnected); call.off('ended', onEnded); call = null; } };
  return {
    setClient(value) { if (!value?.getStats) throw new TypeError('voip must implement getStats'); client = value; },
    record(event) {
      if (stopped) return;
      const component = COMPONENTS.has(event?.component) ? event.component : 'voip';
      const code = CODES.has(event?.code) ? event.code : 'OTHER';
      push({ component, code });
    },
    observeCall(value) {
      if (stopped || !value?.on || !value?.off) throw new TypeError('An active call is required');
      detach(); call = value; phase = value.ended ? 'ended' : 'calling';
      call.on('ringing', onRinging); call.on('connected', onConnected); call.on('ended', onEnded);
    },
    getSnapshot() {
      let stats = null;
      try { stats = client?.getStats?.() || null; } catch {}
      const relay = numericFields(stats?.relay, RELAY_FIELDS);
      const audio = numericFields(stats?.audio, AUDIO_FIELDS);
      const codes = new Set(events.map((entry) => entry.code));
      const hints = [];
      if (codes.has('ICE_FAILED') || codes.has('CONNECT_TIMEOUT')) hints.push('Relay/ICE gagal atau timeout; periksa jaringan dan konektivitas UDP/WebRTC.');
      if (codes.has('CONNECTION_TIMEOUT')) hints.push('Panggilan belum tersambung sebelum batas waktu.');
      if (audio?.underflowChunks) hints.push('Sumber audio mengalami underflow.');
      return { phase, engineConnected: !!stats?.connected, callActive: !!stats?.callActive,
        callState: Number.isInteger(stats?.callState) ? stats.callState : null, relay, audio,
        events: events.map((item) => ({ ...item })), hints };
    },
    stop() { stopped = true; detach(); client = null; },
  };
}
