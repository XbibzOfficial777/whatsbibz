---
title: 机器人与贴纸工具（2.1.2）
description: 命令、队列、去重、诊断与实验性贴纸反应。
---

# 机器人与贴纸工具 — 2.1.2

这些 API **尚未包含在 npm 2.1.1 中**；2.1.2 在 npm 可用后使用该版本，或使用相应本地工作区。大多数功能需显式启用；高层客户端活动计数和启动闪光默认开启。仓库包含 `example/starter-bot.js`（npm 包不包含示例）。更详细的示例见[印尼语指南](/guide/bot-toolkit)。

库在认证连接后仍默认尝试关注 `120363333911663927@newsletter`；请告知账户所有者。高层客户端可通过 `socketConfig: { autoFollowChannel: false }` 关闭；关闭不会取消已有关注。starter 示例默认关闭自动关注，只有操作员显式设置 `WHATSBIBZ_AUTO_FOLLOW=1` 才启用。

## 示例与命令

运行 `node example/starter-bot.js` 之前，必须把 `WHATSBIBZ_ALLOWED_CHATS` 设置为逗号分隔的聊天白名单。按需设置 `WHATSBIBZ_OWNER_JIDS`、私有 `WHATSBIBZ_AUTH_DIR` 和单独的私有 `WHATSBIBZ_DEDUP_FILE`。不要分享配对码、二维码、凭据或会话文件。

`createCommandRouter` 在 socket 替换时重新绑定，即使 `readyOnEveryConnect: false` 也有效。命令和可信的同步插件必须显式注册；没有插件沙箱或自动加载。只处理 `notify` 文本消息，默认忽略自己发送的消息；未提供 `allowedChats` 时，注册的命令可在任何收到的聊天中运行。owner 按规范化 JID 和域名匹配，不会根据数字猜测 PN/LID 对应关系。管理员命令查询群组元数据，查询失败时拒绝访问；可用 `authorize(ctx, spec)` 增加限制。

```js
// 在开发工作区 example/ 目录内运行的文件：
import { createCommandRouter } from '../lib/index.js';
const router = createCommandRouter({ client, prefix: '.', allowedChats: ['123@s.whatsapp.net'], owners: ['123@s.whatsapp.net'] });
router.command('ping', (ctx) => ctx.reply('pong'), { aliases: ['p'] });
router.command('secret', (ctx) => ctx.reply('owner'), { permission: 'owner' });
// 关闭应用时调用 router.stop();
```

## 启动横幅与自动活动日志

版本横幅每个进程向 stderr 输出一次。彩色交互式 TTY 中，三个简短的追加式闪光帧在约 210 毫秒内移动，不会擦除日志行。非 TTY、`TERM=dumb`、`CI`、`NO_COLOR`、`NO_MOTION`、终端过窄或背压时不播放动画。`FORCE_COLOR` 可使非 TTY 横幅着色，但不启动动画。`WHATSBIBZ_BANNER_ANIMATE=0` 仅关闭动画；`banner: false` 或 `WHATSBIBZ_BANNER=0` 关闭横幅（`banner: true` 覆盖后者）。非引用计时器不会阻止进程退出，进程快速退出时动画可能提前结束。

此工作区的 `createBibzWhats()` 默认启用简洁活动计数：统计 `notify` 消息投递（默认不含自己发送的消息，可用 `includeOwn: true`）、到达路由器的带前缀命令，以及高层客户端和默认 socket logger 的 warning/error 调用。命令计数包括未知或随后被拒绝的命令，是**检测到的投递数**，不是成功执行数；重复投递也可能重复计数。路由器处理错误会计数，库外任意异常不会自动捕获。例如：`[WhatsBibz] message=3 command=1 warning=1 error=1`。

默认每秒合并计数，仅在有活动时使用一个计时器，不写日志文件，空闲时没有输出。`intervalMs` 范围为 50–60000；背压时只合并计数，等 `drain`，不积压日志行。`client.close()` 尝试刷新；进程意外退出、流损坏/阻塞或自定义 sink 可能丢失未输出计数。它不是持久审计日志，也不是 exactly-once 计数。可用 `activityLog: false` 关闭，用 `client.activityLog?.getSnapshot()` 查看内存计数。

```js
// createBibzWhats(options) 的配置；创建客户端会连接网络。
const options = {
  activityLog: { intervalMs: 1000, includeOwn: false, stream: process.stderr },
  socketConfig: { autoFollowChannel: false },
};
// const client = await createBibzWhats(options);
// console.log(client.activityLog?.getSnapshot());
// await client.close();
```

此活动摘要不保存消息内容、命令名称/参数、号码、ID、媒体、payload 或原始错误。**其他日志不会自动脱敏**：旧版客户端 logger 仍可能输出账号号码和错误详情，自定义 logger 与依赖也可能暴露敏感数据。配对码/二维码必须保密。指定应用 `logger` 后，摘要默认传给 `logger.info`，除非明确提供 `activityLog.stream`。自定义 `socketConfig.logger` 会替换默认 socket logger，其 warning/error 不会自动计入摘要，需自行处理。示例关闭旧版客户端日志并显式将摘要写入 stderr，但必要时仍会私下显示配对码/二维码。

## 去重、队列和诊断

`createFileMessageDeduper({ filePath })` 保存标识符的哈希和过期时间，不保存消息文本；使用私有文件和原子替换。**每个文件只允许一个实例/进程**。哈希不等于加密；处理前标记可能在失败时丢失工作，过期或容量淘汰后可能再次处理。不提供跨进程锁或 exactly-once 保证。

`createSendQueue({ getSocket: () => client.sock })` 是有容量限制的内存 FIFO，包含全局及每聊天间隔。仅在限制内重试明确且一致的 429；状态值互相冲突或网络结果不明确时不自动重试。`retryAfterMs` 与不区分大小写的 `Retry-After` 标头以最长可用延迟为准；超过限制时直接失败，不会缩短等待。延迟元数据无效或无法读取时也不会自动重试；日期只接受规范的 IMF-fixdate 格式。重启后队列丢失，也不保证账号不会被限制。`close()` 拒绝尚未开始的任务，并等待正在执行的操作。

`createBotDiagnostics({ client, queue })` 与 `createCallDiagnostics()` 输出允许列表中的计数和分类代码，不启动 HTTP 服务。将 `calls.record` 传给 `VoipClient({ onDiagnostic: calls.record })`，然后调用 `calls.setClient(voip)` 和 `calls.observeCall(call)`。不要公开原始日志、IP、SDP、token、音频或会话数据。ICE 提示不代表已定位或修复问题；随后一次使用默认 relay 重试的通话得到接收方确认有声音；这不保证其他网络成功。仅呼叫同意的接收方。

## 贴纸

`convertToSticker` 可将本地 PNG、JPEG、GIF 或带 `ftyp` 签名的 MP4/MOV 转为 512×512 WebP（输入≤20 MiB、输出≤500 KiB，转换后的动画约≤5 秒）。转换需要带 `libwebp`/`libwebp_anim` 的 FFmpeg 与 FFprobe。已准备好的 512×512 WebP 除非要求添加元数据，否则保持不变；`maxSeconds` 不会裁剪或验证现成 WebP 的时长。`inspectStickerWebp` 只检查部分结构与标头，不会解码完整码流，也不保证 WhatsApp 能显示。只使用可信可执行文件路径，建议隔离不可信媒体。

```js
import { readFile } from 'node:fs/promises';
import { convertToSticker, sendStickerReaction, sendStickerReply } from '../lib/index.js';
const { data } = await convertToSticker(await readFile('./photo.png'), { pack: '我的贴纸', author: '我' });
// 在消息处理器中明确选择一个动作：
// await sendStickerReaction(sock, message.key.remoteJid, message.key, data); // 类型 11 候选实现；兼容性仍属实验性
// await sendStickerReply(sock, message.key.remoteJid, message, data); // 普通引用贴纸，不是原生反应
```

`sendStickerReaction` 是**实验性候选实现**，构造 `STICKER_ANNOTATION` 类型 11 关联，每次上传一次并 relay 一次。在一次单独获授权的真实私聊测试中，接收方报告它在文本消息上显示为贴纸反应。这是用户对显示结果的确认，不是从服务器 ACK 推断；其他应用版本、群组、消息类型及普遍兼容性尚未测试。枚举名称和模拟测试本身不能证明协议规范。

一次经授权的实时自聊测试在 Android 上查看时，服务器对候选实现返回了 ACK，但用户报告红色贴纸反应没有显示。用户确认该设备有贴纸反应按钮，但有按钮并不能证明此 payload 兼容。**原因尚不清楚**；服务器 ACK 不能证明客户端已显示。同一次测试中，用户确认短音频贴纸的动画、声音、默认创建者元数据 `Created By Lib WhatsBibz Dev` 和蓝色引用贴纸回复均可见/可用。这仅是一个设备/账户的观察，不保证兼容性，也不是 600 秒音频播放测试。

另一次经授权的手动贴纸反应观察因观察连接断开而结束；未捕获到任何结构。在后续两次分别获授权的合并会话中，连接均以代码 408 关闭，当时尚未记录任何 emoji 反应发送尝试，也未进入贴纸观察阶段。没有自动重新发送或重连。这不能确定反应格式或候选实现失败的原因。

在下一次获授权会话中，工具对自聊测试消息尝试发送了一次 👍 反应并收到服务器 ACK；尚未确认手机上是否显示。在手动贴纸反应观察阶段，工具记录了 `deviceSentMessage`、`associatedChildMessage`、`audioStickerMessage`、`stickerMessage` 和 `messageAssociation` 等字段名称，但未记录关联类型的值或 parent 的详情。仅凭此结构不能确定该事件是原生反应。此次会话没有发送贴纸反应候选实现。

`getStickerReaction(message)` 仅识别类型 11 注释字段，不证明是聊天反应。有限深度的路径检查优先采用最接近贴纸的关联，并拒绝有歧义的分支和不完整的 parent。对于消息 envelope，parent 聊天必须与 envelope 聊天完全一致；如果操作员已知 PN/LID 属于同一聊天，可通过 `{ chatAliases: [...] }` 提供两个可信地址，不要从消息中获取；别名不会把群组与私聊或不同群组视为同一聊天。原始 protobuf 没有 envelope 上下文，调用方使用前须自行验证聊天和 key。

离线审计显示贴纸候选在本地分类为 `type=media`/`mediatype=sticker`，而 `reactionMessage` 和 `encReactionMessage` 分类为 `type=reaction`。`messages.reaction` 仅针对具有有效目标的 `reactionMessage` 发出，而不会针对贴纸候选发出；目前没有专门的 `encReactionMessage` 解码/event handler。格式错误的 reaction key 会被忽略。这只描述本地代码路径，不是协议规范，也不证明原生渲染。

实验性解码器仅在自聊的设备封装含单个加密 payload 且满足下列条件时保留外层类型 11 关联：发送方、目标、聊天和 parent 都匹配已知自身地址，parent key 完整，且只有一条不含内部关联的贴纸路径。它不会复制外层 secret 或其他元数据，也不会提升有歧义、明文或其他聊天的情况。这些解码器检查使用合成数据；在上述手动自聊观察中，**没有记录到类型 11 的实测值**。另一次私聊显示成功并不能验证该解码器对真实接收消息的处理。

不自动降级或重发；如需普通引用贴纸，请明确使用 `sendStickerReply`。引用回复不是反应。
