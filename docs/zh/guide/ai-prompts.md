---
title: AI 智能体提示词
description: 可复制的 WhatsBibz 开发和安全调试提示词。
---

# 可复制的 AI 智能体提示词

点击代码块右上角的**复制**按钮，粘贴给智能体，并替换 `<...>` 中的内容。智能体需要能访问指定仓库或文档。不要粘贴配对码、二维码、会话文件、令牌、私人聊天或他人号码。

::: warning 版本状态
新增 API 需要 **2.1.2** 或相应本地工作区。已发布的 npm 2.1.1 不包含此处所有新 API；请让智能体核对版本和实际导出。
:::

## 创建第一个机器人

```text
请帮我用 @xbibzlibrary/whatsbibz 创建 Node.js ESM 机器人。
需求：<功能及允许的聊天>。环境：<操作系统、Node 版本、包版本或仓库路径>。
先阅读 package.json、快速开始、bot-toolkit 和相关示例。核对实际 API，不要虚构导出；先核对所需版本是否可用。提供安装、文件、环境变量、运行与退出说明；设置聊天和 owner 允许列表，忽略自己的消息。只用 mock 测试，不连接 WhatsApp。
说明自动关注频道默认开启；除非我要求，否则使用 autoFollowChannel: false。保护会话、配对码、二维码和 token。未经我的明确许可，不要登录、配对、发送消息、拨号、修改账号、commit、push 或发布。报告测试和限制。
```

## 贴纸与反应

```text
请在我的 WhatsBibz 项目中实现 <贴纸转换 / 引用贴纸回复 / 贴纸反应>。先核对版本、TypeScript 签名、bot-toolkit 指南和示例。说明 FFmpeg、媒体大小限制、普通引用回复与实验性 type-11 反应的区别。仅使用受信且有大小限制的媒体，不接受聊天中的任意 URL 或可执行文件路径。添加成功和无效输入的 mock 测试。一次私聊显示成功不能保证其他环境兼容。未经允许不要真实发送消息。
```

## 可选的 MP3 通话

```text
请帮我添加显式启用的 .callmp3 命令。先阅读 VoIP 指南和 example/callmp3-command.js，核实实际版本和 API。只允许配置的 owner 和聊天使用，接收方和歌曲从操作员配置的别名选择，不接受聊天中的任意号码或 URL。要求接收方同意和音频播放权，限制时间、大小和 HTTPS 域名，确保清理并添加离线 mock 测试。未经明确许可，不要拨号、配对、发送消息或进行真实重试。
说明 @roamhq/wrtc、FFmpeg/FFprobe、socket 就绪、relayReconnectAttempts 默认 4，以及 Active 或计数器不能单独证明听到声音。一次默认重试的真实通话得到听到音乐的确认，但不能保证所有网络成功。不要泄露 token、会话、SDP、relay IP 或原始日志。
```

## 安全调试

```text
请调查 WhatsBibz 问题：<脱敏后的现象和错误>。先阅读相关源码和文档，区分假设与证据，使用本地/mock 测试复现。ACK、ringing、ICE_FAILED 和 relay 计数不能单独证明根因。不要暴露会话、配对码、二维码、token 或私人消息。任何真实操作前说明目标和操作次数并获得我的明确许可。报告修改、命令、结果与验证边界。
```

另请参阅[快速开始](/zh/guide/getting-started)、[机器人工具](/zh/guide/bot-toolkit)、[VoIP](/zh/guide/voip)和[安全](/zh/security)。
