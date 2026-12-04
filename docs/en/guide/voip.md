---
title: Experimental voice calls
description: Requirements, limitations, and one explicitly authorized outgoing call.
---

# Experimental voice calls

::: warning Experimental: results may vary
VoIP uses an unofficial WhatsApp Web protocol and can remain at **Connecting**. In an earlier authorized live MP3 test, the recipient reported answering but hearing no music; logs showed `ICE_FAILED`, no open relay channel or sent/received relay packets, and only local silence from the feeder. WASM `Active` was not observed. Relay retries were deliberately disabled for this test, so no alternate port was tried. The exact cause is unknown. In a subsequent test with `relayReconnectAttempts: 4` (the default), the recipient confirmed hearing the song; logs showed `Active`, an open relay channel and packets in both directions. This is evidence from one call, not a guarantee for other networks or proof of the previous failure’s cause. `ready`, `ringing`, and even `connected` do not prove audible audio.
:::

Install a platform-compatible `@roamhq/wrtc` native binary (for example, `npm install @roamhq/wrtc@0.10.0`) and put FFmpeg on `PATH`. Call only a consenting recipient and play only audio you are authorized to use. Supply a **trusted** file path to FFmpeg, never arbitrary chat text or URLs. The worker pools can consume substantial memory: the default is 20 workers per pool; lowering `workerPoolSize` (4–20) is experimental and may deadlock. Public STUN responses do not prove access to WhatsApp relays.

## Explicit one-call example

Invoke this function only after an authenticated socket is `open`, and only after consent; do not automatically call it on every reconnect. One bridge owns a socket, and only one outgoing call can be active at a time.

```js
import { VoipClient } from '@xbibzlibrary/whatsbibz';

export async function callOnce(sock, phone, trustedAudioFile) {
  const voip = new VoipClient({
    onDiagnostic: ({ component, code }) => console.log('VoIP:', component, code),
  });
  try {
    await voip.connectWithSocket(sock);
    const call = await voip.call(phone, {
      audioSource: trustedAudioFile,
      connectTimeoutMs: 45_000,
      durationMs: 180_000,
      endOnAudioEnd: true,
    });
    call.on('ringing', () => console.log('Ringing'));
    call.on('connected', () => console.log('WASM is active; audio is not verified'));
    const reason = await call.waitForEnd();
    return { reason, stats: voip.getStats() };
  } finally {
    voip.disconnect(); // does not log out or delete the WhatsApp session
  }
}
```

The feeder supplies silence until the WASM state is `Active`, then starts the source. `connectTimeoutMs` ends a call that never becomes active; `durationMs` counts from dialing, including time waiting for an answer. Set either to `0` to disable that timer. `endOnAudioEnd` defaults to `false` (continue silence); set it to `true` to hang up after a finite source drains. Ask the recipient to confirm actual playback.

## `callMp3`: bounded URL or bytes

This API is **experimental and not released in npm 2.1.1**. The example only defines a function; call it only after the recipient consents to the call and playback.

```js
import { VoipClient } from '@xbibzlibrary/whatsbibz';

export async function playOnce(sock, consentingPhone) {
  const voip = new VoipClient({
    mp3AllowedHosts: ['u.pone.rs'], // operator-controlled, not chat-provided
    onDiagnostic: ({ component, code }) => console.log('VoIP:', component, code),
  });
  try {
    await voip.connectWithSocket(sock);
    const call = await voip.callMp3(consentingPhone, {
      url: 'https://u.pone.rs/axpaolfr.mp3',
      setupTimeoutMs: 30_000, connectTimeoutMs: 45_000,
      durationMs: 180_000, audioEndGraceMs: 1_000,
    });
    call.on('connected', () => console.log('Active state; audibility not proven'));
    const reason = await call.waitForEnd();
    return { reason, stats: voip.getStats() };
  } finally { voip.disconnect(); }
}
```

Alternatively supply `{ data: mp3Bytes }` as a trusted `Buffer`/`Uint8Array` after independently bounding the read; do not use a raw chat-supplied local path. Supply exactly one of `url` and `data`. The bytes are copied, the initial stream is checked with FFprobe, and FFmpeg receives bytes over a `pipe`-only protocol. Preflight is not a full-bitstream validation.

- URLs require an exact operator allow-listed HTTPS hostname on port 443; credentials, literal IPs, redirects and non-public addresses are rejected. Every IPv4 DNS answer is checked, then a vetted address is pinned while TLS verifies the original hostname. IPv6-only hosts are unsupported. No redirects, cookies, or compressed HTTP responses. Use egress firewalling too; these checks are not a universal sandbox. Do not let chat senders change the allow-list or executable paths.
- Default limit: 20 MiB (`mp3MaxBytes` can be reduced), total DNS/download timeout 15 seconds and FFprobe timeout 10 seconds; buffering needs additional memory. `callMp3` does not open local audio-source paths. FFmpeg and FFprobe executables must be available.
- `setupTimeoutMs` defaults to 30 seconds for recipient preparation, `connectTimeoutMs` to 45 seconds, and `durationMs` to 360 seconds from dial including ringing. `callMp3` requires bounds of 1–60 seconds, 1–60 seconds, and 1–600 seconds, respectively. Download/probe occur before dial timers; an underlying lookup may still complete after a timeout, but its late result cannot start a call. `disconnect()` cancels preparation and closes the bridge. These limits do not cover the initial `connectWithSocket()`; apply an application-level timeout and disconnect if bridge initialization stalls.
- Silence is supplied until `Active`; the source starts once, and same-format capture pause/resume does not restart it. A mid-song PCM format change ends with `audio_error` and `CAPTURE_RECONFIGURED`. At EOF, `callMp3` waits `audioEndGraceMs` (default 1 second, max 5) and hangs up; this grace does not prove the final samples reached the recipient. `lastAudio` contains local counters only: `underflowChunks` counts starvation before EOF; `postEofSilenceChunks` counts intentional silence after EOF.
- The sample URL was downloaded with the bounded policy; the 60.0555-second local sample was also fully exercised through FFmpeg, the feeder and a mock sink, with PCM matching a reference decode. This is **not** a real call or proof of sound on a phone.

## Opt-in bot command example

`example/callmp3-command.js` in the checkout registers `.callmp3 <recipient-alias> <song-alias>` and is not included in the npm tarball. Register it explicitly with a router configured with strict `owners` and `allowedChats`. Recipients and URLs are operator configuration, never arbitrary chat arguments. The default router ignores `fromMe` messages; change that only with an explicit authorization design.

```js
import { registerCallMp3 } from './example/callmp3-command.js';

// `router` is createCommandRouter configured with owners and allowedChats.
const mp3Command = registerCallMp3(router, {
  allowedHosts: ['u.pone.rs'],
  songs: { example: 'https://u.pone.rs/axpaolfr.mp3' },
  recipients: { friend: process.env.CONSENTING_RECIPIENT_PHONE },
});
// An owner in an allowed chat can type: .callmp3 friend example
// Call mp3Command.stop() on shutdown before closing the router/client.
```

One attempt per command, no automatic retries or calls on reconnect. The example bounds bridge initialization to 60 seconds and releases the bridge after completion. Get the recipient's consent separately. The older `VoipClient.call(..., { audioSource })` is still for trusted sources only and does not apply `callMp3`'s URL policy.

## Diagnostics and sessions

- `getStats().connected` means the bridge is attached, not that call media connected. Relay packet counters are application counters, not a network capture of ICE packets; zero does not prove no ICE packets traversed the network. They do not prove audible playback.
- `ICE_FAILED` indicates relay ICE failure; `CONNECTION_TIMEOUT` means the call did not become active in time (for example, it was not answered) and does not by itself establish the cause. By default the implementation may retry the advertised port on the same relay IP; this is not a connection guarantee. `relayReconnectAttempts` accepts integers 0–4 (default 4); zero disables repeat attempts per relay and idle ICE restart until call cleanup, as in the test above. It does not prevent retries by an application or another layer.
- `READY_TIMEOUT_ASSUMED` means the WASM ready callback was not observed within 15 seconds and the legacy fallback continued on an assumption, not proof of readiness.
- Avoid sensitive packet/SDP dumps and never share numbers, tokens, pairing codes, or session files. `CALL_DUMP_RELAY_PACKETS_PATH` creates a sensitive dump and should normally remain disabled.
- Prefer `preserveSession: true` and `await client.close()` when shutting down. Individual auth files use same-directory rename; this is not a multi-file transaction or a power-loss guarantee. Save failures are logged, and server-side session rejection remains possible. Keep private, tested backups.
