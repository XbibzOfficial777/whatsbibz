---
title: AI agent prompts
description: Copyable prompts for building and debugging WhatsBibz applications responsibly.
---

# Copyable AI agent prompts

Use the **copy** button at the top right of each block, paste the prompt into your agent, and replace `<...>` with your requirements. The agent needs access to the referenced repository or documentation. Do not paste pairing codes, QR data, session files, tokens, private chats, or other people's phone numbers into an agent.

::: warning Version status
The new APIs require **2.1.2** or a matching local checkout. Published npm 2.1.1 does not contain every new API here. Ask the agent to verify the installed version and exports.
:::

## Build a first bot

```text
Help me build a Node.js ESM bot with @xbibzlibrary/whatsbibz.
Requirements: <feature and permitted chats>. Environment: <OS, Node version, installed package or repository path>.
Read package.json, getting-started, bot-toolkit and relevant examples first. Verify actual APIs; do not invent exports; verify that the required version is available. Show installation, files, environment variables, run and shutdown instructions. Use a chat and owner allow-list and ignore own messages. Test using mocks, without contacting WhatsApp.
Disclose that auto-follow is enabled by default; use autoFollowChannel: false unless requested. Keep session credentials, tokens, pairing codes and QR private. Never log in, pair, send, call, modify an account, commit, push or publish without my explicit authorization. Report tests and limitations.
```

## Stickers and reactions

```text
Implement <sticker conversion / quoted sticker reply / sticker reaction> in my WhatsBibz project. Verify the package version, TypeScript signatures, bot-toolkit guide and examples. Explain FFmpeg prerequisites, size limits and the difference between a quoted reply and the experimental type-11 reaction. Use trusted bounded media; do not accept arbitrary URLs or executable paths from chat. Add mock success and invalid-input tests. A single observed direct-chat reaction does not guarantee compatibility elsewhere. Do not send live messages without my permission.
```

## Opt-in MP3 call

```text
Help me add an opt-in .callmp3 command to my WhatsBibz bot. Read the VoIP guide and example/callmp3-command.js; verify the actual API and version first. Permit only configured owners and chats, and select the recipient and song from operator-configured aliases, never arbitrary chat input. Require recipient consent and audio rights, exact HTTPS host allow-list, time and size limits, cleanup and offline mock tests. No live calls, messages, pairing or retries without explicit authorization.
Explain @roamhq/wrtc, FFmpeg/FFprobe, socket readiness, relayReconnectAttempts default 4, and why Active or counters alone do not prove audibility. One live default-retry call was reported audible, not guaranteed on all networks. Do not reveal tokens, sessions, SDP, relay IPs or raw logs.
```

## Debug safely

```text
Investigate this WhatsBibz problem: <sanitized symptom and error>. Read relevant source and documentation first; distinguish hypotheses from evidence and reproduce with local/mock tests. ACK, ringing, ICE_FAILED and relay counters alone do not prove the root cause. Never expose session credentials, QR, pairing code, tokens or private messages. Before live action, describe the target and number of actions and obtain explicit permission. Report the change, commands, results and verification limits.
```

See [Getting started](/en/guide/getting-started), [Bot toolkit](/en/guide/bot-toolkit), [VoIP](/en/guide/voip), and [Security](/en/security).
