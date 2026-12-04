// Development-checkout starter. This file is not included in the npm tarball.
// Configure an explicit allow-list before starting; never put session files in Git.
import path from 'node:path';
import { createBibzWhats, createBotDiagnostics, createCommandRouter, createFileMessageDeduper, createSendQueue } from '../lib/index.js';

process.umask(0o077);
const list = (value) => String(value || '').split(',').map((s) => s.trim()).filter(Boolean);
const allowedChats = list(process.env.WHATSBIBZ_ALLOWED_CHATS);
const owners = list(process.env.WHATSBIBZ_OWNER_JIDS);
if (!allowedChats.length) throw new Error('Set WHATSBIBZ_ALLOWED_CHATS to an explicit comma-separated list of chat JIDs.');
const authDir = process.env.WHATSBIBZ_AUTH_DIR || 'starter-session';
const dedupFile = process.env.WHATSBIBZ_DEDUP_FILE || path.join('starter-state', 'messages.json');
const autoFollowChannel = process.env.WHATSBIBZ_AUTO_FOLLOW === '1';

// This starter opts OUT of library auto-follow unless the operator explicitly
// enables it. The library default itself is still true and disclosed publicly.
// Keep the wrapper's older verbose connection logs quiet; the compact activity
// stream reports only counters. Pairing/QR must still be kept private.
const quiet = { info() {}, warn() {}, error() {}, ok() {}, debug() {} };
const client = await createBibzWhats({ phone: process.env.WHATSBIBZ_PHONE, authDir, preserveSession: true, printQR: true,
  logger: quiet, activityLog: { stream: process.stderr }, socketConfig: { autoFollowChannel } });
client.on('pairing-code', (code) => console.log('Masukkan pairing code di HP:', code));
client.on('newsletter-follow.update', ({ status }) => console.log('Auto-follow channel:', status));
client.on('give-up', () => console.error('Koneksi dihentikan; periksa sesi dan log privat.'));

const store = await createFileMessageDeduper({ filePath: dedupFile, ttlMs: 86_400_000 });
const queue = createSendQueue({ getSocket: () => client.sock, maxPending: 100 });
const health = createBotDiagnostics({ client, queue });
const router = createCommandRouter({ client, prefix: '.', allowedChats, owners, deduper: store,
  onError: () => console.error('Perintah gagal; periksa konfigurasi dan koneksi.') });
router.command('ping', async ({ chatId, message }) => queue.send(chatId, { text: 'pong' }, { quoted: message }));
router.command('health', async ({ chatId, message }) => queue.send(chatId, { text: JSON.stringify(health.getSnapshot()) }, { quoted: message }), { permission: 'owner' });
client.on('open', () => console.log('Bot siap; command: .ping dan .health (owner).'));

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  router.stop(); health.stop();
  await Promise.allSettled([queue.close(), client.close()]);
  await store.close();
}
process.once('SIGINT', () => { void shutdown(); });
process.once('SIGTERM', () => { void shutdown(); });
