---
title: 实验性语音通话
description: 限制、依赖和一次经授权的呼出示例。
---

# 实验性语音通话

::: warning 实验性功能：结果可能不同
VoIP 使用非官方 WhatsApp Web 协议，可能停留在 **Connecting**。此前一次获授权的真实 MP3 测试中，接收方报告已接听但没有听到音乐；日志显示 `ICE_FAILED`、没有打开的 relay channel 或收发的 relay 包，feeder 只输出本地静音，且未观察到 WASM `Active`。本次测试特意禁用 relay 重试，未尝试备用端口；确切原因未知。随后使用默认的 `relayReconnectAttempts: 4` 测试时，接收方确认听到了音乐；日志显示 `Active`、relay channel 打开并有双向数据包。这只是一次通话的证据，不保证其他网络成功，也未确定先前失败的原因。`ready`、`ringing` 甚至 `connected` 都不能证明对方听到声音。
:::

安装适用于当前平台的 `@roamhq/wrtc` native binary（例如 `npm install @roamhq/wrtc@0.10.0`），并确保 FFmpeg 位于 `PATH`。只呼叫同意的接收方，只播放有权使用的音频。FFmpeg 输入必须为**可信**文件路径，不要直接使用聊天文本或任意 URL。WASM 默认每个 worker 池 20 个线程，内存占用较高；`workerPoolSize` 可设为 4–20，但减小线程池仍属实验性，可能发生死锁。公共 STUN 有响应也不能证明 WhatsApp relay 可访问。

## 显式触发一次通话

仅在 socket 已登录并 `open`、且接收方同意之后调用；不要在每次重连时自动重复呼叫。每个 socket 只能有一个 bridge，同时只能有一个呼出通话。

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
    call.on('ringing', () => console.log('响铃'));
    call.on('connected', () => console.log('WASM 已激活；音频尚未验证'));
    const reason = await call.waitForEnd();
    return { reason, stats: voip.getStats() };
  } finally {
    voip.disconnect(); // 不会登出或删除 WhatsApp session
  }
}
```

在 WASM 状态变为 `Active` 之前，feeder 只发送静音；之后才开始播放音源。`connectTimeoutMs` 限制未连接等待时间；`durationMs` 从拨号开始计算，包含等待接听的时间。设为 `0` 可禁用对应 timer。`endOnAudioEnd` 默认为 `false`（音频结束后继续静音）；设为 `true` 则在有限音频播完后挂断。实际播放情况仍需接收方确认。

## `callMp3`：受限制的 URL 或字节

该 API 仍属**实验性，尚未包含在 npm 2.1.1 中**。示例仅定义函数；必须先取得接收方对通话和播放的同意。

```js
import { VoipClient } from '@xbibzlibrary/whatsbibz';

export async function playOnce(sock, consentingPhone) {
  const voip = new VoipClient({
    mp3AllowedHosts: ['u.pone.rs'], // 由操作员配置，不从聊天中获取
    onDiagnostic: ({ component, code }) => console.log('VoIP:', component, code),
  });
  try {
    await voip.connectWithSocket(sock);
    const call = await voip.callMp3(consentingPhone, {
      url: 'https://u.pone.rs/axpaolfr.mp3',
      setupTimeoutMs: 30_000, connectTimeoutMs: 45_000,
      durationMs: 180_000, audioEndGraceMs: 1_000,
    });
    call.on('connected', () => console.log('状态已激活；尚未证明能听到音频'));
    const reason = await call.waitForEnd();
    return { reason, stats: voip.getStats() };
  } finally { voip.disconnect(); }
}
```

也可提供 `{ data: mp3Bytes }`（可信的 `Buffer`/`Uint8Array`，读取前须自行限制大小）；不要使用聊天提供的本地路径。`url` 与 `data` 必须且只能提供一个。字节会被复制，FFprobe 检查初始流，FFmpeg 通过仅允许 `pipe` 协议的管道接收字节；预检不验证完整码流。

- URL 必须与操作员允许的 HTTPS hostname 完全匹配且使用端口 443；拒绝 URL 凭据、IP 字面量、redirect 和非公共地址。检查全部 IPv4 DNS 结果并固定一个通过检查的地址，同时 TLS 验证原始 hostname。不支持只有 IPv6 的主机。不跟随 redirect，不使用 cookie，也不接受压缩 HTTP 响应。还应配置出口防火墙；这些检查不是通用沙箱，不能让聊天发送者更改允许列表或可执行文件路径。
- 默认最多 20 MiB（可降低 `mp3MaxBytes`），DNS/下载总超时 15 秒，FFprobe 超时 10 秒；缓冲会消耗额外内存。`callMp3` 不打开本地音源路径。需要 FFmpeg 和 FFprobe。
- `setupTimeoutMs` 默认 30 秒（接收方准备），`connectTimeoutMs` 默认 45 秒，`durationMs` 从拨号开始默认 360 秒（包含响铃）。`callMp3` 分别限制为 1–60 秒、1–60 秒和 1–600 秒。下载/预检发生在拨号计时之前；超时后底层 lookup 仍可能完成，但迟到的结果不会发起通话。`disconnect()` 取消准备并关闭 bridge。这些限制不包含最初的 `connectWithSocket()`；若 bridge 初始化停滞，请设置应用级超时并调用 `disconnect()`。
- `Active` 之前发送静音，之后音源只启动一次；相同格式的采集暂停/恢复不会重播。播放中 PCM 格式变化会以 `audio_error` 和 `CAPTURE_RECONFIGURED` 结束。音频结束后等待 `audioEndGraceMs`（默认 1 秒，最多 5 秒）并挂断；这不证明最后的样本已送达。`lastAudio` 只是本地计数：`underflowChunks` 统计 EOF 前的数据不足，`postEofSilenceChunks` 统计 EOF 后有意发送的静音。
- 上述示例 URL 已通过受限策略下载；60.0555 秒本地样本已通过 FFmpeg、feeder 和模拟 sink 完整离线测试，PCM 与参考解码一致。这**不是真实通话**，也不能证明手机能听到声音。

## 可选 bot 命令示例

checkout 中的 `example/callmp3-command.js` 显式注册 `.callmp3 <接收方别名> <歌曲别名>`，不包含在 npm tarball 中。router 必须配置严格的 `owners` 与 `allowedChats`；接收方和 URL 由操作员预先配置，不使用聊天传入的任意值。默认 router 忽略 `fromMe` 消息；只有明确设计授权后才更改。

```js
import { registerCallMp3 } from './example/callmp3-command.js';

// `router` 是已配置 owners 和 allowedChats 的 createCommandRouter。
const mp3Command = registerCallMp3(router, {
  allowedHosts: ['u.pone.rs'],
  songs: { example: 'https://u.pone.rs/axpaolfr.mp3' },
  recipients: { friend: process.env.CONSENTING_RECIPIENT_PHONE },
});
// 允许的聊天中的 owner 可以输入：.callmp3 friend example
// 关闭 router/client 前调用 mp3Command.stop()。
```

每次命令只尝试一次，不自动重试或在重连时呼叫；示例把 bridge 初始化限制为 60 秒，通话结束后释放 bridge。须单独取得接收方同意。旧版 `VoipClient.call(..., { audioSource })` 仍只适用于可信音源，不应用 `callMp3` 的 URL 限制。

## 诊断与会话

- `getStats().connected` 仅表示 bridge 已连接 socket，不表示媒体已连接；relay 包计数是应用计数器，不是网络 ICE 抓包；零不证明网络中没有 ICE 包，也不能证明声音已播放。
- `ICE_FAILED` 表示 relay ICE 失败；`CONNECTION_TIMEOUT` 表示通话未及时进入活动状态（例如无人接听），不能单凭此确定原因。默认可尝试同一 relay IP 公布的备用端口，但不保证成功。`relayReconnectAttempts` 可设为 0–4 的整数（默认 4）；设为 0 会在通话清理前禁用每个 relay 的重试和空闲 ICE restart，如上述测试。它不会阻止应用或其他层发起重试。
- `READY_TIMEOUT_ASSUMED` 表示 15 秒内未观察到 WASM ready 回调，旧兼容行为基于假设继续；这不是准备就绪或通话成功的证明。
- 避免输出敏感包/SDP；不要分享号码、token、配对码或会话文件。`CALL_DUMP_RELAY_PACKETS_PATH` 会创建敏感 dump，生产环境应保持关闭。
- 建议使用 `preserveSession: true` 并在关闭时 `await client.close()`。单个 auth 文件通过同目录 rename 替换，但这不是多文件事务，也不能保证断电后持久化；保存错误会写入日志，服务器仍可能拒绝会话。请保留私密且经过验证的备份。
