# OpenCode Sidechat

**English** · [简体中文](README.zh-CN.md)

Ask a follow-up in a side panel while your main session keeps working. Sidechat takes a snapshot of the conversation when you send your first question. You can send selected findings back to the main session or keep the whole discussion in a new tab.

**OpenCode Desktop only** · Community plugin v0.2.1 · [MIT](LICENSE)

Choose **Plan or Build, a model and reasoning effort** for each sidechat. Plan is the default. **Build shares the main session's workspace.** File changes take effect immediately, even if you never merge a message.

Tested on Windows with OpenCode Desktop (Rune) 2.6.7. Sidechat uses the experimental GUI API 1.22. Other desktop versions and operating systems are untested. The panel is unavailable in the terminal and web apps.

[Install](#install) · [Install with an AI assistant](#install-with-an-ai-assistant) · [Example](#example) · [Usage](#usage) · [Permissions and data](#permissions-and-data) · [FAQ](#faq) · [Development](#development) · [Changelog (Chinese)](CHANGELOG.md)

![The main session is working on sign-in tests while Sidechat suggests three checks for older clients.](docs/images/sidechat-en.png)

*These examples use OpenCode Desktop 2.6.7, Sidechat v0.2.0 and a simulated conversation. v0.2.1 adds selectors below the input.*

## Example

Your main session is refactoring sign-in. Type `/sidechat What should we test for older clients?` in that session. You can follow up in the panel with “How do we test simultaneous requests?” without explaining the refactor again.

| Send two test cases back | Pick up a discussion later |
| --- | --- |
| ![Merge preview with two edited regression tests ready for review](docs/images/merge-en.png) | ![Sidechat history with two discussions and an unsent rollout question](docs/images/history-en.png) |
| Select **Merge into main**, trim the answer to the two tests you want, then **Confirm merge**. If the main session is busy, the message waits in its queue. | Select **+** to explore a different question. Open **History** to resume any sidechat or draft for this main session. |

If the tests deserve their own task, select **Promote to new session**. The new tab keeps the original snapshot and your follow-up discussion.

**Merging sends a user message.** The main agent may act on it. Existing messages and Git history stay unchanged.

## Install

Start with a working OpenCode Desktop session. Sidechat uses its existing service and model settings, so you don't need another API key. Choose one method below, then [enable the plugin](#enable-the-plugin).

**Upgrading from v0.2.0?** Sidechats now default to OpenCode's Plan mode and follow its tool permissions. Build can change shared project files immediately, even if you never merge a reply.

### Install from GitHub Releases

1. Open **Releases → v0.2.1 → Assets** in this repository. Download `opencode-sidechat-0.2.1.zip`. This package requires no Node.js installation.
2. Extract the ZIP and put the enclosed `opencode-sidechat` folder in `%USERPROFILE%\.config\opencode\plugins\`. If Desktop uses `OPENCODE_CONFIG_DIR`, use the `plugins\` folder inside that directory instead. For an existing installation, see [Update or uninstall](#update-or-uninstall).
3. Check that `plugin.toml` is directly under `plugins\opencode-sidechat\`. Some ZIP tools create an extra folder with the same name.

### Install with an AI assistant

Give an assistant that can manage files on your computer **this repository's GitHub URL** and the following prompt:

```text
Install Sidechat v0.2.1 for OpenCode Desktop on Windows from the GitHub
repository I provided. Ask for the URL if it's missing. Download only
opencode-sidechat-0.2.1.zip from that repository's v0.2.1 release.
Stop unless its SHA-256 matches:
9619149b346c5b1ce50ba5377f35a579a56bc471eee0cbc74ae5d0a0be71c220

Use Desktop's OPENCODE_CONFIG_DIR, or %USERPROFILE%\.config\opencode
if unset. The target is plugins\opencode-sidechat under that directory.
Extract to a temporary folder first. Check plugin.toml for the ID
opencode-sidechat and version 0.2.1. The other files must be init.ts,
core.ts, i18n.ts, panel.ts and thread.ts. Stop on links, unexpected files
or an identity mismatch.

Install if absent. Skip identical files. Ask me before replacing a different
version or local edits. If approved, back up the old folder outside plugins
before replacing it. Leave other plugins and OpenCode settings alone.
Verify all six installed files and report the version, location and backup.
Don't approve permissions or restart the app for me. Remind me to review
server-write in Desktop and press Ctrl+Shift+J in an existing conversation.
```

The assistant can verify the files. You decide whether to enable the plugin in Desktop.

### Install from source

Clone the repository or extract **Code → Download ZIP**. With Node.js 24 and npm available, open PowerShell in the directory containing `package.json`:

```powershell
npm.cmd run plugin:install
npm.cmd run plugin:status
```

The installer copies six files from `gui/`. You can skip `npm install`. The script leaves the app and its settings alone. `plugin:status` compares files with your source checkout; check approval in Desktop. For an older installation, use `npm.cmd run plugin:update`.

You can also copy `gui/` into the plugins directory yourself and rename it `opencode-sidechat`. The result should look like this:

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

### Enable the plugin

In OpenCode Desktop, review the name **OpenCode Sidechat**, the source directory and the [`server-write` permission](#permissions-and-data) before choosing **Enable**. You can manage approval in **Settings → Extensions → Plugins**. Updates may require fresh approval.

Open a session with at least one message and press **`Ctrl+Shift+J`**. If the panel is missing after first approval, save your work, quit Desktop normally and reopen it.

## Usage

Sidechat follows **Settings → Preferences → Language**. It supports English, Simplified Chinese and Traditional Chinese, with English as the fallback. Switching languages preserves messages, drafts and edited previews. The conversation and model determine the language of replies.

| Action | What happens |
| --- | --- |
| Title bar chat bubble, `Ctrl+Shift+J` or `/sidechat` | Opens a blank panel. Add a question after `/sidechat` to ask immediately. |
| `Ctrl+Enter` or **Send** | The first question creates the snapshot. Later questions continue the same discussion. |
| Select the source excerpt | Jumps to the original message when available. Otherwise, only the session title appears. |
| **+** or close and reopen | Starts fresh. Earlier answers can finish in the background. |
| **History** | Reopens a sidechat or draft for the current main session. Clear a standalone draft to remove it. |
| **Stop** | Stops the current sidechat while the main task continues. |
| **Archive sidechat** | Removes it from panel history. OpenCode keeps the archived session and its current permissions. |

### Choose a mode, model and reasoning effort

Use the controls below the sidechat input. Each sidechat or draft remembers its own settings. Changes apply when you send the next message. Until then, summaries and promotion use the session's last applied settings. The main session keeps its own settings.

- **Plan / Build**: New and legacy chats start in OpenCode's native Plan mode, which can use tools and write plan files under your project rules. Select Build to edit code. Avoid editing the same file in both sessions. Stopping, archiving or cancelling a merge leaves file edits in place.
- **Model**: New chats start with the main session's model and effort. Click the model name to search by model or provider. Before switching providers, check that you can share the inherited conversation with the new provider.
- **Reasoning effort**: The menu lists the selected model's supported options. Changing models keeps a compatible setting or resets to Default. Models without options hide this control.
- **Tool requests**: Review the action and resources, then select **Allow once** or **Reject**. For questions that require a form, follow the prompt to the sidechat's Desktop tab.

### Merge into main

Choose **Merge into main** below a completed answer. Select **Answer**, **Q&A**, **Full chat** or **Summary**. Full chat includes only visible exchanges after the snapshot. It skips failed or incomplete answers, tool output and reasoning.

Check the destination, edit the preview and select **Confirm merge**. **Merged** means the main session received the message. A busy session may still have it queued. **Cancel** sends nothing to the main session.

An answer and its Q&A share one merge: sending either prevents sending the other for that turn. Full chat and Summary can each be sent once per conversation update.

### Promote to new session

Wait for the reply to finish or select **Stop**, then choose **Promote to new session** and confirm the title. Sidechat makes the session visible and opens it in a new tab with its current permissions. For legacy chats, promotion removes the plugin's read-only restrictions. This needs no additional model request. Unsent drafts remain available separately after promotion or archiving.

## Permissions and data

| Item | Scope |
| --- | --- |
| `server-write` | Lets the plugin create forks, select modes and models, answer permission requests, migrate legacy permissions, send messages, stop generation, rename sessions and archive them. Enable only a source you trust. |
| Sidechat tools | OpenCode applies agent, project and session permissions. Allowed actions can run without a prompt. Legacy chats migrate on the next new question. Retries of pending legacy questions retain read-only restrictions. |
| Context | The model can see copied history, including prior tool results. The panel shows only the source and new exchanges. An in-progress reply may be absent. Later main-session messages do not sync. Both sessions read the same live project files. |
| Server storage | OpenCode stores the conversation. Other authorized clients may see sidechats hidden from the Desktop session list. |
| Local storage | Desktop keeps session links, mode, model, effort, original permissions, source excerpts, titles, timestamps, drafts, merge records and pending promotions. Pending delivery checks also retain the submitted text until resolved or discarded. |
| Model costs | Questions and processing a merged message may incur charges. Selecting **Summary** makes an extra model request even if you later cancel. |

Keep secrets and private material out of questions, drafts and previews. Tool permissions cannot hide sensitive information already in the conversation.

## FAQ

**Why does the panel reopen blank?**

Each opening starts a fresh question. Use **History** for earlier sidechats and drafts. In Desktop 2.6.7, `/btw` opens a built-in feature. Use `/sidechat` for this plugin.

**Why does it still say “Responding…”?**

Select **Refresh sidechat**. The server may still report a running task after a model connection drops. Check the service's model and network connection. If needed, press **Stop** and wait for it to finish before asking again. If you use a proxy, check the service's startup environment and bypass the proxy for loopback addresses.

**Did my question or merge go through before I disconnected?**

Reopen the sidechat from **History** and select **Check question status** or **Check merge status**. Sidechat checks the queue and history without resending. If the message is missing, retry the original text or discard it. If another version arrived, check the destination first. Unconfirmed previews stay in the current window. A forced quit can lose recent edits.

**What if I lose the connection during a fork or promotion?**

Check the session list for an unlinked fork before trying again. For an interrupted promotion, choose **Resume promotion** and review the title. If someone removed or archived the fork, **Unlink** clears the local association and leaves server permissions alone.

## Update or uninstall

For manual updates, move the old `opencode-sidechat` folder outside `plugins` as a backup, then put the new folder in place. With Node.js, run the appropriate command from the new source directory:

```powershell
npm.cmd run plugin:update      # Back up the installed version and update it
npm.cmd run plugin:uninstall   # Move the plugin out of the scan path and keep a backup
```

The scripts keep backups in `.sidechat-backups/` under the configuration directory. They stop if they encounter links, another plugin or unexpected files. To restore a backup, return the saved plugin folder to its original location.

Before uninstalling, promote any sidechats you plan to keep using and archive the rest. Disable the plugin in Desktop, then run the uninstall command or remove its folder. Uninstalling preserves server history and leaves sidechat permissions in place.

## Development

Use Node.js 24 on Windows. Avoid loading the installed copy and the development copy together.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run check
npm.cmd test
npm.cmd run dev
```

`dev` launches Desktop in your current environment with `--plugin-dir` and `--plugin-hot`. Use trusted source only. The integration tests below use the CLI executable to start an isolated background service with a temporary profile and a local mock model. The panel runs only in Desktop.

```powershell
$cli = Get-Process opencode-cli | Select-Object -First 1 -ExpandProperty Path
node tests/integration.mjs $cli
node tests/desktop.mjs $cli
$env:SIDECHAT_TEST_FAULTS = '1'
try { node tests/desktop.mjs $cli } finally { Remove-Item Env:SIDECHAT_TEST_FAULTS }
```

You can also set `$cli` to a trusted executable path. The desktop test accepts a second argument for the Desktop executable. Use `SIDECHAT_TEST_INSTALL=1` to test installation and approval in the temporary profile, `SIDECHAT_TEST_DIR` for an extracted plugin and `SIDECHAT_TEST_LEGACY` for migration from an older folder. Screenshots stay in `.test-output/`.

| Command | Output |
| --- | --- |
| `npm.cmd run pack:zip` | Installable ZIP with the six runtime files |
| `npm.cmd run pack:source` | Source ZIP with documentation, tests and lockfile |
| `npm.cmd pack` | Local npm archive with a `./gui-experimental` entry point |

Project notes in Chinese: [Design](CONTEXT.md) · [Conventions](CONVENTIONS.md) · [Open tasks](TASKS.md)

## Report a problem

Include the plugin and Desktop versions, operating system, steps to reproduce, expected result and actual result. Use a fictional prompt. Redact usernames, paths, session IDs and private content. Keep configuration files, full logs, request headers and test output private.

Official documentation: [GUI plugins](https://opencode.ai/docs/build/plugins/gui/) · [Plugin loading](https://opencode.ai/docs/plugins/) · [Server API](https://opencode.ai/docs/build/api/) · [Permissions](https://opencode.ai/docs/permissions/)
