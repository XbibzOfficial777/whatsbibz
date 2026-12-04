---
title: Reply to a video with a sound sticker
description: Turn a video into one experimental WhatsApp sticker with its original audio.
---

# Reply to a video with a sound sticker

This **experimental** feature converts a replied-to video into **one animated sticker with its original audio**, not a sticker plus a separate voice note. WebP alone carries no audio: WhatsBibz uploads an animated WebP and an Ogg Opus audio clip separately, then combines them inside a single `audioStickerMessage`. `sock.sendMessage(jid, { sticker: webp })` alone makes a regular **silent** sticker.

::: warning Release and compatibility
The helpers are available since npm **2.1.0** (not **2.0.0**), but 2.1.0 takes at most **5 seconds** of audio and animation. Version **2.1.1** attempts audio up to **600 seconds (10 minutes)** inside one sticker, with animation up to 5 seconds. The runnable sample bot is only in the repository.

Long audio is experimental: recipients may reject, truncate, or fail to play it. A [WhatsApp test-build investigation](https://www.androidauthority.com/whatsapp-sound-stickers-apk-teardown-3724247/) reported much shorter editor limits; it does not establish every client's behavior. An earlier authorized live test confirmed a short sticker displayed and played on one account; it did **not** verify ten-minute playback.
:::

::: tip Metadata watermark in the development checkout
This change is **not in npm 2.1.1**; use 2.1.2 when available or a matching checkout. In version 2.1.2, `convertVideoToSoundSticker()` and `sendVideoAsSoundSticker()` add EXIF with pack name `WhatsBibz` and default publisher **`Created By Lib WhatsBibz Dev`**. This is sticker information/metadata, **not text overlaid on the picture**; whether the metadata is shown or retained depends on the WhatsApp client. The `pack`, `author`, `emojis`, and `packId` options can customize it: `pack`, `author`, and `packId` are at most 128 UTF-8 bytes each, with at most 8 emojis of 32 bytes each. The final WebP including EXIF remains within 500 KiB; if needed the encoder tries lower quality or fails rather than silently dropping the watermark.

In one authorized live test of this checkout, the owner confirmed that the creator information was displayed. This is one device/account observation, not a guarantee for all clients.
:::

## 1. Prepare

- Use a supported, patched Node.js release and the current repository checkout. The example bot is in the repository, **not** the npm tarball.
- Install `ffmpeg` **and** `ffprobe` on PATH. FFmpeg must include `libwebp_anim` and `libopus`. On Ubuntu/Debian, `sudo apt-get install ffmpeg` is one option. Elsewhere use a trusted build with both encoders.
- Use a normal MP4/MOV video that you have permission to process, with an audible audio track, at most **20 MiB**. View-once media is rejected.
- You must be authorized to operate the bot account and destination chat. Channel auto-follow remains **on by default** on sockets; see [configuration and opt-out](/en/guide/message-recipes).

```bash
git clone https://github.com/XbibzOfficial777/whatsbibz.git
cd whatsbibz
npm ci
ffmpeg -version
ffprobe -version
ffmpeg -hide_banner -encoders | grep -E 'libwebp_anim|libopus'
```

## 2. Run the sample in your own chat

Replace the sample digits with the bot's actual number. These POSIX commands explicitly opt in to commands sent from the bot's own account; by default those commands are ignored.

```bash
export WHATSAPP_PHONE='6281234567890'
export WHATSBIBZ_ALLOWED_JID="${WHATSAPP_PHONE}@s.whatsapp.net"
export WHATSBIBZ_ALLOW_SELF_COMMANDS=1
export WHATSBIBZ_AUTH_DIR="$HOME/.whatsbibz/my-bot-session"
mkdir -p "$WHATSBIBZ_AUTH_DIR" && chmod 700 "$WHATSBIBZ_AUTH_DIR"
node example/message-recipes.js
```

1. If not already linked, enter the terminal code in WhatsApp: **Linked devices → Link a device → Link with phone number**. Never share the code or session files.
2. Wait for **Socket siap** (socket ready). In your self-chat, send an audible video or use a normal video that can still be downloaded.
3. **Reply to the video** with `.sa`. The aliases `!soundsticker` and `!sticker-audio` also work. Alternatively, send a video with one of those commands in its caption.
4. Wait for processing. If the sticker appears silent, tap its sound icon and check your volume and WhatsApp version.

Your self-chat can arrive as a PN (`@s.whatsapp.net`) **or** an LID (`@lid`). With `WHATSBIBZ_ALLOW_SELF_COMMANDS=1`, the sample accepts both identities **of the authenticated socket only**; unrelated JIDs remain blocked. Old self-commands are filtered by timestamp to reduce replay, with a two-second clock allowance. Do not run two processes against the same session folder. For a second sender account, leave self-command opt-in unset and set `WHATSBIBZ_ALLOWED_JID` to the actual incoming PN or LID: the sample does not guess other users' mappings.

## 3. Use the API in your own application

For ten-minute audio, install `npm install @xbibzlibrary/whatsbibz@2.1.1` or use the corresponding checkout. Version 2.1.0 still has a 5-second audio limit. Call this function after authorization from the latest socket's `ready` message handler. This is a handler excerpt, not a complete bot; use the repository example for linking, filtering and deduplication.

```js
import { extractMessage, downloadVideoForSoundSticker, sendVideoAsSoundSticker } from '@xbibzlibrary/whatsbibz';

const allowedJid = process.env.WHATSBIBZ_ALLOWED_JID; // pre-authorized JID, not arbitrary input
export async function onMessage(sock, incoming) {
  const jid = incoming?.key?.remoteJid;
  if (!allowedJid || jid !== allowedJid || incoming.key.fromMe) return;
  const item = extractMessage(incoming);
  if (item?.type !== 'text' || item.text.trim().toLowerCase() !== '.sa') return;
  try {
    const video = await downloadVideoForSoundSticker(incoming, { mediaHost: sock.getMediaHost() });
    const sent = await sendVideoAsSoundSticker(sock, jid, video, { quoted: incoming, startSeconds: 0, maxAudioSeconds: 600 });
    console.log('Message created:', sent.key.id); // not proof of display or playback
  } catch (error) {
    console.error('Sticker failed:', typeof error?.code === 'string' ? error.code : 'unexpected');
  }
}
```

`downloadVideoForSoundSticker()` downloads a quoted or directly sent video. `sendVideoAsSoundSticker()` also accepts a trusted MP4/MOV `Buffer`. `startSeconds` selects the same starting point for both tracks (default `0`). `maxAudioSeconds` is an integer from 1–600, default `600`; use `{ maxAudioSeconds: 5 }` for a shorter clip, without a compatibility guarantee. Conversion `timeoutMs` limits **each** FFmpeg/FFprobe process (default 120,000 ms, maximum 300,000 ms); download defaults to 30,000 ms with a maximum of 120,000 ms. `ffmpegPath` and `ffprobePath` select trusted executables. `convertVideoToSoundSticker()` provides offline WebP and Ogg conversion. See the TypeScript declarations for all options.

## Limits and troubleshooting

| Situation | What to do |
|---|---|
| `.sa` gets no response | Wait for **Socket siap** and send a new reply. For self-chat enable the opt-in and use the bot's own JID; for another account configure the actual incoming PN/LID. Check connection and authorization. |
| `NO_AUDIO` / `SILENT_AUDIO` | Use a video with audible audio in the selected segment. There is no silent fallback to a regular sticker. |
| `FFMPEG_NOT_FOUND` / `FFMPEG_FAILED` | Check `ffmpeg`, `ffprobe`, `libwebp_anim`, `libopus`, and MP4/MOV support. |
| `FFMPEG_TIMEOUT` | A subprocess exceeded its time limit; use a simpler video or cautiously raise `timeoutMs`. |
| `VIDEO_TOO_LARGE` / `STICKER_TOO_LARGE` / `INVALID_AUDIO` | Check the 20 MiB input, 500 KiB WebP, and 4 MiB audio limits; use a smaller or simpler video. |
| `VIDEO_METADATA_MISSING` / `VIDEO_DOWNLOAD_FAILED` | The media may have expired or lack metadata; ask the sender to resend a normal video. |
| `VIEW_ONCE_REJECTED` | Use a normal video with its owner's permission; view-once is deliberately rejected. |
| Visible but silent / not visible | Tap the sound icon, check volume and update WhatsApp. Feature support varies; a server ACK does not prove display or sound. |

In version 2.1.1, audio from the video is clipped to at most **600 seconds (10 minutes)**; shorter available audio is retained. Mono 48 kHz/48 kbps Ogg Opus is limited to **4 MiB**. The visual takes at most **5 seconds** from the same starting point, producing a 512 × 512 animated WebP up to **500 KiB**, encoded to loop. MP4/MOV input remains limited to **20 MiB**, so long videos may need compression first. These are implementation limits, **not** official WhatsApp limits or a playback guarantee.

## Session and security

Reuse the same private session directory. On POSIX restrict the directory to `700` and files to `600`; use equivalent Windows ACLs. Stop normally: `await client.close()` does not log out, while `client.logout()` deletes auth. The sample uses `preserveSession: true` to prevent recognized automatic wrapper wipes. WhatsApp can still revoke a device, so re-pairing may sometimes be required. Never commit, upload or share session keys.

Downloads are size-limited, pinned to a trusted CDN host, reject redirects, and verify the **plaintext** SHA-256 before conversion. The legacy download path does not verify the media MAC, so this is not full authenticity verification. Restrict senders, rate, size, duration, network access and resources; run an up-to-date FFmpeg in an isolated environment for untrusted video. Temporary files are removed after normal completion, but a force kill or power loss may leave them behind. Sample deduplication is in memory only; production needs persistent deduplication and careful retry handling when relay status is uncertain.

## Evidence and references

Offline tests check protobuf wire fields, two mocked encrypted uploads, one mocked relay, and original audio decoded near the end of a 600-second clip; a 610-second input is verified to be truncated. An earlier authorized live test was only for a short sticker: it received a server ACK and the owner confirmed rendering and sound. API return, ACK, delivery, display and audible playback are distinct outcomes. The fields `audioStickerMessage` and `StickerMessage.audioMessage` were also identified in a [community protocol inspection](https://github.com/rexxzyid/elaina-baileys/issues/44); this is not an official Meta specification.
