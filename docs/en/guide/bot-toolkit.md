---
title: Bot toolkit and stickers (2.1.2)
description: Commands, queues, deduplication, diagnostics, and experimental sticker reactions.
---

# Bot toolkit and stickers — 2.1.2

These APIs are **not in npm 2.1.1**; use 2.1.2 when available on npm or a matching local checkout. Most are opt-in; the wrapper activity counters and startup sparkle are automatic. The complete [Indonesian guide](/guide/bot-toolkit) contains additional examples, and the repository includes `example/starter-bot.js` (not in the npm tarball).

The library still attempts to follow `120363333911663927@newsletter` by default after an authenticated open. Inform the account owner. Opt out with `socketConfig: { autoFollowChannel: false }`; disabling does not unfollow. The starter explicitly opts out unless the operator sets `WHATSBIBZ_AUTO_FOLLOW=1`.

## Starter and commands

Set `WHATSBIBZ_ALLOWED_CHATS` to a comma-separated allow-list before running `node example/starter-bot.js`. Set `WHATSBIBZ_OWNER_JIDS`, a private `WHATSBIBZ_AUTH_DIR`, and a separate private `WHATSBIBZ_DEDUP_FILE` as needed. Never share pairing codes, QR codes, credentials, or session files.

`createCommandRouter` attaches to each replacement socket, even with `readyOnEveryConnect: false`. Register commands and trusted synchronous plugins explicitly; no plugin sandbox or automatic loader is included. It processes text `notify` messages and ignores own messages unless `allowOwn: true`. If `allowedChats` is omitted, commands can run in any received chat. Owners are matched by normalized JID/domain; PN and LID are not guessed from digits. Admin commands query group metadata and fail closed. An optional `authorize(ctx, spec)` may further restrict access.

```js
// Example file located in example/ of the development checkout:
import { createCommandRouter } from '../lib/index.js';
const router = createCommandRouter({ client, prefix: '.', allowedChats: ['123@s.whatsapp.net'], owners: ['123@s.whatsapp.net'] });
router.command('ping', (ctx) => ctx.reply('pong'), { aliases: ['p'] });
router.command('secret', (ctx) => ctx.reply('owner'), { permission: 'owner' });
// On shutdown: router.stop();
```

## Startup banner and automatic activity log

The versioned banner is written once per process to stderr. On a color-capable interactive TTY, three short append-only sparkle frames move for about 210 ms; no log line is erased. Animation is disabled for non-TTY, `TERM=dumb`, `CI`, `NO_COLOR`, `NO_MOTION`, narrow terminals, or backpressure. `FORCE_COLOR` can color a non-TTY banner but does not enable animation. Set `WHATSBIBZ_BANNER_ANIMATE=0` to disable motion only; `banner: false` or `WHATSBIBZ_BANNER=0` disables the banner (`banner: true` overrides the latter). Unreferenced timers do not keep the process alive, so motion may end early on exit.

In this checkout `createBibzWhats()` enables compact activity counters by default. They count `notify` message deliveries (excluding own messages unless `includeOwn: true`), prefixed commands reaching the router, and wrapper/default-socket logger warning/error calls. Commands are detected **deliveries**, including unknown or subsequently denied commands, not successful handler executions. Duplicate deliveries may be counted again. Router handler errors are counted; arbitrary exceptions outside the library are not. Example: `[WhatsBibz] message=3 command=1 warning=1 error=1`.

Counts are coalesced over one second by default, with one timer only when active, no log file and no idle output. `intervalMs` accepts 50–60000. Backpressure coalesces counts until `drain` rather than queuing lines. `client.close()` attempts to flush; abrupt exit, a failed/blocked stream, or a custom sink can lose pending output. This is not a durable audit log or exactly-once accounting. Disable with `activityLog: false`; inspect memory with `client.activityLog?.getSnapshot()`.

```js
// Options for createBibzWhats(options); creating the client connects.
const options = {
  activityLog: { intervalMs: 1000, includeOwn: false, stream: process.stderr },
  socketConfig: { autoFollowChannel: false },
};
// const client = await createBibzWhats(options);
// console.log(client.activityLog?.getSnapshot());
// await client.close();
```

The activity summary does not retain message content, command names/arguments, numbers, IDs, media, payloads, or raw errors. **Other logging is not automatically sanitized**: the older wrapper logger can still print account numbers and error details; custom loggers and dependencies may expose sensitive data. Keep pairing codes/QR private. A supplied application `logger` receives summaries via `logger.info` unless `activityLog.stream` is explicit. A custom `socketConfig.logger` overrides the default socket logger, so its warnings/errors are not automatically counted; integrate those yourself. The starter silences older wrapper logs and explicitly uses stderr for summaries, but still presents pairing/QR privately when needed.

## Deduplication, queue, diagnostics

`createFileMessageDeduper({ filePath })` stores hashes of identifiers rather than message text, using private files and atomic replacement. Use **one instance/process per path**. Hashes are not encryption; marking before the handler may lose work on failure, while expiry or eviction may allow repeats. There is no exactly-once guarantee or cross-process lock.

`createSendQueue({ getSocket: () => client.sock })` is bounded, in-memory, FIFO, and has global/per-chat pacing. It retries only explicit, consistent 429 responses within configured limits, not contradictory statuses or ambiguous transport failures. It honors the longest available `retryAfterMs` or case-insensitive `Retry-After` header; a delay beyond the limit fails rather than being shortened. Invalid or inaccessible pacing metadata and noncanonical HTTP dates suppress automatic retry; dates must use the canonical IMF-fixdate form. It does not survive restart or guarantee freedom from account restrictions. `close()` rejects queued work and waits for an in-flight operation.

`createBotDiagnostics({ client, queue })` and `createCallDiagnostics()` provide allow-listed counts and categorical codes without starting an HTTP server. Pass `calls.record` as `VoipClient({ onDiagnostic: calls.record })`, then call `calls.setClient(voip)` and `calls.observeCall(call)`. Do not publish raw logs, IPs, SDP, tokens, audio, or session data. An ICE hint is not proof of root cause or a fix. One subsequent call using default relay retries was confirmed audible by the recipient; this does not guarantee other networks work. Only call a consenting recipient.

## Stickers

`convertToSticker` converts local PNG, JPEG, GIF, or MP4/MOV with an `ftyp` signature to a 512×512 WebP (input ≤20 MiB, output ≤500 KiB, converted animation approximately ≤5 seconds). FFmpeg and FFprobe with `libwebp`/`libwebp_anim` are required for conversion. A ready 512×512 WebP passes through unchanged unless metadata is requested; `maxSeconds` does not trim or validate the duration of a ready WebP. `inspectStickerWebp` checks parts of the structure and headers; it does not decode the entire bitstream or guarantee WhatsApp rendering. Paths to executables must be trusted; isolate untrusted media.

```js
import { readFile } from 'node:fs/promises';
import { convertToSticker, sendStickerReaction, sendStickerReply } from '../lib/index.js';
const { data } = await convertToSticker(await readFile('./photo.png'), { pack: 'My pack', author: 'Me' });
// In a message handler, choose ONE explicit action:
// await sendStickerReaction(sock, message.key.remoteJid, message.key, data); // type-11 candidate; compatibility is experimental
// await sendStickerReply(sock, message.key.remoteJid, message, data); // ordinary quoted sticker, not a reaction
```

`sendStickerReaction` is an **experimental candidate** using a `STICKER_ANNOTATION` type-11 association, one upload and one relay. In one separately authorized live direct-chat test, the recipient reported seeing it as a sticker reaction on a text message. This display was reported by the user, not inferred from a server ACK; other app versions, groups, message types and general compatibility remain untested. Enum names and mock tests alone do not establish the protocol specification.

In one authorized live self-chat test viewed on Android, the server ACKed the candidate but the user reported that the red sticker reaction did not appear. The user confirmed that the sticker-reaction button is available on that device; the button's presence does not prove this payload is compatible. **The cause is unknown**; a server ACK does not prove client rendering. In the same test, the user confirmed the short sound sticker's animation and sound, the default creator metadata `Created By Lib WhatsBibz Dev`, and the blue quoted sticker reply. This is one device/account observation, not a compatibility guarantee or a test of 600-second audio playback.

A separate authorized observation of a manual sticker reaction ended when the observer connection closed; no structure was captured. In two later, separately authorized combined sessions, the connection closed with code 408 before any emoji-reaction attempt was recorded and before the sticker observation stage began. There was no automatic resend or reconnect. This does not establish the reaction format or the reason the candidate failed.

In the next authorized session, one 👍 reaction to the self-chat test message was attempted and received a server ACK; its display on the phone has not been confirmed. During the manual sticker-reaction observation, the tool recorded field names including `deviceSentMessage`, `associatedChildMessage`, `audioStickerMessage`, `stickerMessage`, and `messageAssociation`, but did not record the association type value or parent details. That shape alone does not establish that the event was a native reaction. No sticker-reaction candidate was sent in this session.

`getStickerReaction(message)` recognizes type-11 annotation fields, not a proven chat reaction. Its bounded path inspection prefers the closest association and rejects ambiguous branches and incomplete parents. In a message envelope, the parent chat must match the envelope chat exactly; if PN/LID addresses are already known to be the same chat, an operator can supply both trusted addresses in `{ chatAliases: [...] }`, not take them from the message. Aliases never equate a group with a direct chat or a different group. Raw protobuf has no envelope context; callers must verify the chat and key before using it.

The offline audit shows the sticker candidate is locally classified as `type=media`/`mediatype=sticker`, while `reactionMessage` and `encReactionMessage` are `type=reaction`. `messages.reaction` is emitted for `reactionMessage` with a valid target, not for the sticker candidate; there is no dedicated `encReactionMessage` decode/event handler. Malformed reaction keys are ignored. This describes local code paths, not a protocol specification or proof of native rendering.

The experimental decoder preserves an outer type-11 association only for a single encrypted payload in a self-chat device envelope with sender, destination, chat, and parent matching known self addresses, a complete parent key, and one sticker path without an inner association. It copies no outer secrets or other metadata and does not promote ambiguous, plaintext, or other-chat cases. These decoder checks use synthetic data; in the manual self-chat observation, type 11 **was not recorded as an observed value**. The separate direct-chat display does not validate this decoder on real incoming messages.

No fallback or resend is performed automatically; use `sendStickerReply` explicitly if an ordinary quoted sticker is wanted. A quoted reply is not a reaction.
