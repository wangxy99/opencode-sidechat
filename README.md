# OpenCode Sidechat · 侧边追问

在 OpenCode Desktop 的右侧开一条独立对话，让主任务继续运行。侧聊继承提问那一刻的上下文。讨论结束后，你可以挑选结论发回主会话，也可以保留完整历史，单独开一个新任务。

**社区插件 · v0.2.0 · 简体中文 / 繁體中文 / English · [MIT](LICENSE)**

已验证：Windows、OpenCode Desktop (Rune) 与 CLI 2.6.7。使用实验性 GUI 接口 1.22，其他版本和平台尚未验证。

[English quick start](#english-quick-start) · [使用示例](#使用示例) · [安装](#安装) · [使用](#使用) · [权限与数据](#权限与数据) · [常见问题](#常见问题) · [开发与测试](#开发与测试) · [更新记录](CHANGELOG.md)

![OpenCode Desktop 左侧的登录模块重构仍在工作，右侧已列出旧客户端的三项兼容性测试](docs/images/sidechat.png)

*左边继续写测试，右边已经给出三条兼容性建议。截图来自 OpenCode Desktop 2.6.7，使用本地模拟对话。*

## 使用示例

主会话正在重构登录模块。按 `Ctrl+Shift+J` 打开侧栏，或直接在主会话输入 `/sidechat 旧客户端需要补哪些兼容性测试？`。侧聊已经知道你在改登录流程，可以接着问「怎么验证并发刷新只执行一次？」。

| 选两条建议发回主会话 | 稍后接着聊 |
| --- | --- |
| ![合入预览：已把三项建议编辑为两条测试要求，等待确认](docs/images/merge.png) | ![侧聊历史：两条独立追问和一条未发送的上线方案草稿](docs/images/history.png) |
| 点击 **合入主会话**，删掉暂时用不到的建议，再点 **确认合入**。主任务忙时，消息会排队。 | 点 **＋** 另开一条侧聊。下次打开侧栏，从 **历史** 找回这个主会话下的追问和草稿。 |

如果想把兼容性测试交给单独的会话继续做，选择 **升为新会话**。新标签页会保留分叉时的上下文和后续讨论。

**合入会发送一条用户消息。** 主会话可能根据这条消息采取行动。合入不会修改历史消息或执行 Git 合并。

## English quick start

Ask a question in a separate panel while the main session keeps working. Sidechat takes a snapshot of the conversation when you send your first question. Its tools are limited to permitted file reads and searches. The model can still see the copied context. Questions and summaries may incur model charges.

1. On Windows, open PowerShell in the extracted source folder. With Node.js 24 installed, run `npm.cmd run plugin:install` (or `npm.cmd run plugin:update` for an existing installation).
2. In OpenCode Desktop, verify the path and review **OpenCode Sidechat**’s `server-write` permission before enabling it. Tested with Desktop and CLI 2.6.7.
3. In a session with existing messages, press `Ctrl+Shift+J` or type `/sidechat What could break?`. Reopen previous chats and drafts from **History**.
4. **Merge into main** lets you edit and send a message. A busy main session queues it. You can also promote the entire sidechat to its own tab.

The plugin follows **Settings → Preferences → Language**. It supports English, Simplified Chinese and Traditional Chinese, with English as the fallback. Changing the interface language leaves your conversations and drafts intact.

## 安装

先确认 OpenCode Desktop 已能正常对话。下面两种安装方式任选一种；插件复用桌面端连接的服务及会话模型，无需另配 API 密钥。

### 从源码安装

克隆仓库或下载并解压 GitHub 的 **Code → Download ZIP**。在含 `package.json` 的目录打开 PowerShell，使用 Node.js 24 和 npm 执行：

```powershell
npm.cmd run plugin:install
npm.cmd run plugin:status
```

安装脚本仅复制 `gui/` 中的六个文件，无需先运行 `npm install`。它不会启动或关闭桌面端，也不会改写 OpenCode 配置。`plugin:status` 检查文件是否一致，授权状态请在桌面端查看。已有旧版请使用 `npm.cmd run plugin:update`。

### 手动安装

不使用 Node.js 时，将源码中的 `gui` 文件夹复制到 `%USERPROFILE%\.config\opencode\plugins\`，并将复制后的文件夹命名为 `opencode-sidechat`。如果拿到的是插件安装包 `opencode-sidechat-<版本>.zip`，直接将其中的同名文件夹解压到该目录即可。

如果设置了 `OPENCODE_CONFIG_DIR`，请使用它下面的 `plugins` 目录。安装与启动应使用相同的环境。最终目录结构：

```text
plugins/
└── opencode-sidechat/
    ├── plugin.toml
    ├── init.ts
    ├── core.ts
    ├── i18n.ts
    ├── panel.ts
    └── thread.ts
```

### 启用

打开 OpenCode Desktop，核对插件名称 **OpenCode Sidechat**、来源目录及 `server-write` 权限后选择 **Enable**。也可在 **Settings → Extensions → Plugins** 管理授权。更新代码后可能需要重新批准。

进入已有消息的主会话，按 **`Ctrl+Shift+J`** 打开侧栏。若首次授权后没有入口，请保存工作并正常退出、重新打开桌面端。

## 使用

插件自动跟随桌面端 **设置 → 偏好设置 → 语言**，支持简体中文、繁體中文和英语。其他语言暂用英语。切换语言不会翻译聊天记录、草稿或已编辑的合入内容。模型回复的语言仍由对话和模型决定。

| 操作 | 结果 |
| --- | --- |
| 标题栏气泡、`Ctrl+Shift+J`、`/sidechat` | 打开空白侧栏。也可以使用 `/sidechat 问题` 直接提问。 |
| `Ctrl+Enter` 或「发送」 | 首次发送才分叉，后续提问在同一条侧聊中继续。 |
| 点击顶部来源摘录 | 跳到主会话对应的提问。无法确认来源时只显示会话名。 |
| 「+」或关闭再打开 | 开始一条新侧聊。先前的回答仍可在后台生成。 |
| 「历史」 | 恢复当前主会话下的任意一条侧聊或草稿。清空未发送的独立草稿即可移除。 |
| 「停止」 | 仅中断当前侧聊，主会话继续运行。 |
| 「归档侧聊」 | 从侧栏历史中移除关联。服务端保留归档会话及只读限制。 |

### 合入主会话

在已完成的回答下选择 **合入主会话**。可选「当前回答」「当前问答」「全部记录」或「侧聊摘要」。全部记录只取分叉后可见的问答，跳过失败和未完成的回答、工具输出及推理内容。

先检查目标会话和预览，再编辑、确认。主任务忙碌时，消息在服务端排队。**已合入** 表示主会话已收到消息，可能还没开始处理。当前回答和对应问答共用一次合入机会；全部记录与摘要分别按对话进度去重。取消预览不会发送消息。

### 升为新会话

等回复完成或点击「停止」，再选择 **升为新会话** 并确认标题。插件恢复分叉时的会话权限，将同一会话加入列表并打开新标签页。升级不需要重新请求模型。升级或归档后，尚未发送的草稿会单独保留。

## 权限与数据

| 项目 | 范围 |
| --- | --- |
| `server-write` | 用于创建分叉、设置权限、发送消息、停止生成、更新标题和归档。请只启用可信来源的插件。 |
| 侧聊工具 | 仅允许原规则中可直接使用的 `read`、`grep` 和 `glob`。需要审批的操作一律拒绝，无法识别代理时禁用工具。 |
| 主会话上下文 | 模型可使用分叉时服务端复制的历史，包括已有工具结果。侧栏只展示来源和新问答。正在生成的回复可能未复制，之后的主会话进度不会同步。两边读取同一项目的当前文件。 |
| 服务端 | OpenCode 保存会话历史。侧聊在桌面列表中隐藏，其他有访问权限的客户端仍可能看到它。 |
| 本地存储 | 桌面端保存会话关联、原权限、来源摘录、标题、时间、草稿、合入标记和待升级状态。等待核对时还保存已提交的原文，核对完成或放弃后清除待核对记录。 |
| 模型费用 | 追问和主会话处理合入消息可能产生费用。选择「侧聊摘要」会额外调用模型，即使随后取消合入。 |

不要把密钥、私人文件或未经许可的内容放入提问、草稿或合入预览。只读权限限制工具操作，无法隔离已经进入上下文的敏感信息。

## 常见问题

**为什么每次打开都是空白？**

这是默认行为。点击「历史」恢复以前的侧聊或草稿。OpenCode 2.6.7 的 `/btw` 属于内置功能，本插件使用 `/sidechat`。

**一直显示「正在回答…」怎么办？**

先点刷新。当前版本在服务端仍标记为运行时可能持续显示这一提示，包括模型连接中断的情况。检查 OpenCode 服务的模型和网络状态；如需中断，点「停止」并确认已停止后再提问。使用代理时，检查服务启动环境，并确保本机回环地址绕过代理。

**追问或合入时断线了，怎样避免重复发送？**

从「历史」回到原侧聊，点击「核对追问结果」或「核对合入结果」。插件会检查队列和历史，重连后不会自动补发。只有确认找不到消息时才可按原文重试或放弃。如果提示已收到另一版内容，请先核对目标会话。未确认的预览仅在当前窗口保留，强制退出可能丢失最近的编辑。

**分叉或升级时断线了怎么办？**

首次分叉成功但未收到回执时，服务端可能已有一条未关联的会话，先检查会话列表。升级中断时选「继续完成会话升级」并核对标题。若分叉已被外部删除或归档，「解除关联」仅清除本地绑定，不会修改服务端权限。

### 更新与卸载

在新版源码根目录执行对应命令：

```powershell
npm.cmd run plugin:update      # 备份已安装版本后更新
npm.cmd run plugin:uninstall   # 移出插件目录，保留备份
```

脚本将备份放在配置目录的 `.sidechat-backups/` 下。遇到链接、其他插件或额外文件时会停止。恢复时可将备份的插件文件夹放回原位。

卸载前请先将需要继续使用的侧聊升级，其余可归档。然后在桌面端禁用插件，执行卸载命令或移除对应插件目录。卸载不会删除服务端记录，也不会自动恢复侧聊权限。

## 开发与测试

在 Windows 上使用 Node.js 24。运行开发模式前，请避免同一插件同时从常规目录和开发目录加载。

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run check
npm.cmd test
npm.cmd run dev
```

`dev` 使用 `--plugin-dir` 和 `--plugin-hot` 启动桌面端，直接加载可信源码。它会使用当前桌面环境。以下集成测试另行创建临时目录、独立服务和本地模拟模型：

```powershell
$cli = Get-Process opencode-cli | Select-Object -First 1 -ExpandProperty Path
node tests/integration.mjs $cli
node tests/desktop.mjs $cli
$env:SIDECHAT_TEST_FAULTS = '1'
try { node tests/desktop.mjs $cli } finally { Remove-Item Env:SIDECHAT_TEST_FAULTS }
```

也可将 `$cli` 设为可信的 CLI 可执行文件路径。桌面测试接受第二个参数指定桌面程序。`SIDECHAT_TEST_INSTALL=1` 验证临时安装与授权，`SIDECHAT_TEST_DIR` 指定解压后的插件目录，`SIDECHAT_TEST_LEGACY` 指定用于迁移测试的旧版目录。截图留在 `.test-output/`。

| 命令 | 用途 |
| --- | --- |
| `npm.cmd run pack:zip` | 生成只含六个运行文件的插件安装包。 |
| `npm.cmd run pack:source` | 按清单生成完整源码 ZIP，含文档、测试和锁文件。 |
| `npm.cmd pack` | 生成带 `./gui-experimental` 入口的 npm 压缩包，不上传。 |

详见 [设计与协议](CONTEXT.md)、[开发及发布约定](CONVENTIONS.md) 和 [待验证事项](TASKS.md)。

## 反馈问题

请提供插件、桌面端和 CLI 版本、操作系统、最小复现步骤、预期和实际结果。用虚构问题复现，提交前遮挡用户名、项目路径、会话标识和私人内容。请勿直接上传配置文件、完整日志、请求头或测试输出目录。

官方参考：[GUI 插件](https://opencode.ai/docs/build/plugins/gui/) · [插件加载](https://opencode.ai/docs/plugins/) · [服务端 API](https://opencode.ai/docs/build/api/) · [权限](https://opencode.ai/docs/permissions/)
