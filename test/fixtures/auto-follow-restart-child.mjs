// A synthetic bot process for the offline restart test. It connects only to a
// local WebSocket and replaces WhatsApp metadata/follow operations with fakes.
import { once } from 'node:events';
import { createBibzWhats } from '../../lib/index.js';

const silent = { info() {}, warn() {}, error() {}, ok() {}, debug() {} };
const marker = 'offline-restart-fixture';
const syntheticMe = { id: '0:99@s.whatsapp.net', name: 'Offline fixture' };
const role = process.env.WHATSBIBZ_TEST_ROLE;
const disabled = process.env.WHATSBIBZ_TEST_DISABLE_FOLLOW === '1';
const rejectFollow = process.env.WHATSBIBZ_TEST_REJECT_FOLLOW === '1';
const wsUrl = new URL(process.env.WHATSBIBZ_TEST_WS_URL);
if (wsUrl.protocol !== 'ws:' || wsUrl.hostname !== '127.0.0.1') throw new Error('Only a loopback test socket is allowed');
// The test must not resolve a real WA web version or fetch any remote data.
globalThis.fetch = async () => { throw new Error('Network fetch is disabled in the offline fixture'); };

const client = await createBibzWhats({
  authDir: process.env.WHATSBIBZ_TEST_AUTH_DIR,
  logger: silent,
  banner: false,
  fetchLatestVersion: false,
  preserveSession: true,
  socketConfig: {
    waWebSocketUrl: wsUrl.toString(),
    connectTimeoutMs: 5000,
    fireInitQueries: false,
    ...(disabled ? { autoFollowChannel: false } : {}),
  },
});

try {
  const sock = client.sock;
  const restored = sock.authState.creds.offlinePersistenceMarker === marker &&
    sock.authState.creds.registered === true && sock.authState.creds.me?.id === syntheticMe.id;
  if (!sock.ws.isOpen) await once(sock.ws, 'open', { signal: AbortSignal.timeout(5000) });

  const metadataCalls = [];
  const followCalls = [];
  const statuses = [];
  sock.newsletterMetadata = async (type, jid) => {
    metadataCalls.push({ type, jid });
    return { viewer_metadata: { role } };
  };
  sock.newsletterFollow = async (jid) => {
    followCalls.push(jid);
    if (rejectFollow) {
      const error = new Error('Synthetic follow rejection');
      error.statusCode = 403;
      throw error;
    }
    return {};
  };
  client.on('newsletter-follow.update', ({ status }) => statuses.push(status));

  // This is a synthetic open event; the local WebSocket does not authenticate
  // with WhatsApp, and no live account or user session is used.
  sock.ev.emit('connection.update', { connection: 'open' });
  await new Promise((resolve) => setImmediate(resolve));

  // Save synthetic registered credentials and a test marker; no actual pairing
  // occurred. The next independent process reloads them in preservation mode.
  sock.authState.creds.offlinePersistenceMarker = marker;
  sock.authState.creds.registered = true;
  sock.authState.creds.me = syntheticMe;
  sock.ev.emit('creds.update', { offlinePersistenceMarker: marker, registered: true, me: syntheticMe });
  await client.close();
  process.stdout.write(`RESTART_TEST_RESULT ${JSON.stringify({ restored, metadataCalls, followCalls, statuses })}\n`);
} finally {
  await client.close();
}
