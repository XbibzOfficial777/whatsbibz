// Compile-only API contract; does not contact WhatsApp.
import {
  createBibzWhats, createCommandRouter, createFileMessageDeduper, createSendQueue, createBotDiagnostics, createBotActivityLogger,
  createCallDiagnostics, VoipClient, convertToSticker, addStickerExif, inspectStickerWebp,
  sendStickerReaction, sendStickerReply, buildStickerReactionPayload, getStickerReaction, proto,
} from '../lib/index.js';
import type { WAMessage, WAMessageKey, WASocket, CommandContext, SendQueueStats } from '../lib/index.js';

async function compileOnly(sock: WASocket, message: WAMessage, key: WAMessageKey, sticker: Buffer) {
  const client = await createBibzWhats({ preserveSession: true, activityLog: { intervalMs: 500, includeOwn: true, stream: process.stderr }, socketConfig: { autoFollowChannel: false } });
  client.activityLog?.recordCommand();
  const activityMessages: number | undefined = client.activityLog?.getSnapshot().pending.messages; void activityMessages;
  const extraActivity = createBotActivityLogger({ client, intervalMs: 1000, stream: { write: (_line: string) => {} } });
  extraActivity.recordWarning(); extraActivity.flush(); extraActivity.stop();
  // @ts-expect-error activityLog accepts booleans or options, not strings
  void createBibzWhats({ activityLog: 'verbose' });
  const deduper = await createFileMessageDeduper({ filePath: 'private/dedupe.json', ttlMs: 60_000 });
  const queue = createSendQueue({ getSocket: () => client.sock, maxPending: 10 });
  const stats: SendQueueStats = queue.getStats(); void stats;
  const health = createBotDiagnostics({ client, queue });
  const router = createCommandRouter({ client, owners: ['123@s.whatsapp.net'], deduper,
    authorize: async (ctx, spec) => ctx.sender.length > 0 && spec.permission !== 'admin' });
  router.command('ping', async (ctx: CommandContext) => { await queue.send(ctx.chatId, { text: 'pong' }, { quoted: ctx.message }); }, { aliases: ['p'], permission: 'owner' });
  router.use((r) => { r.command('hello', (ctx) => ctx.reply('hi')); });
  health.getSnapshot().queue?.pending;
  const diag = createCallDiagnostics();
  const voip = new VoipClient({ onDiagnostic: diag.record });
  diag.setClient(voip);
  const result = await convertToSticker(sticker, { pack: 'Pack', author: 'Author', animated: false });
  const tagged = addStickerExif(result.data, { emojis: ['😀'] });
  inspectStickerWebp(tagged).isAnimated;
  await sendStickerReply(sock, key.remoteJid!, message, tagged);
  await sendStickerReaction(sock, key.remoteJid!, key, tagged);
  const prepared: proto.Message.IStickerMessage = {};
  buildStickerReactionPayload(key.remoteJid!, key, prepared);
  getStickerReaction(message)?.parentKey.id;
  getStickerReaction(message, { chatAliases: ['123@s.whatsapp.net', '456@lid'] })?.parentKey.id;
  // @ts-expect-error Alias lists must be explicitly supplied as an array.
  getStickerReaction(message, { chatAliases: '123@s.whatsapp.net' });
  router.stop(); health.stop(); diag.stop(); await queue.close(); await deduper.close(); await client.close();
}
void compileOnly;
