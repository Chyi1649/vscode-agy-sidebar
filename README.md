# vscode-agy-sidebar

**English** | [简体中文](README.zh-CN.md)

[![Platform: Windows | macOS | Linux](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D6.svg)](#requirements)
[![Dependencies: Zero](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#security--privacy)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A lightweight, **zero-dependency, 100% local** VS Code extension for **Windows, macOS, and Linux** that turns the official **Antigravity (`agy`) CLI** into a Codex-desktop-like persistent conversation sidebar and editor-area terminal workflow — no more typing `/resume` by hand.

> **Disclaimer**: This is an unofficial community extension and is not affiliated with, endorsed by, or maintained by Google or Google Antigravity.

![Main Showcase](docs/showcase-main.jpg)

![Sidebar Details and Taskbar Comparison](docs/showcase-details.jpg)

---

## Features

- **Persistent Left Sidebar (`Antigravity` → `Conversations`)**:
  - Lists local conversations in reverse chronological order via the official `agy conversations list --sort age --limit 0`.
  - **Grouped by Project Folder**: Enriches conversations read-only from `~/.gemini/antigravity-cli/conversation_summaries.db` (using Node's built-in `node:sqlite`, with automatic fallback to `history.jsonl`). Highlights the currently open VS Code workspace on top, with a one-click toggle between **Project Grouped** and **Flat Chronological** views.
  - **Separate Favorites (`★`) & Pinning (`📌`)**:
    - **Favorite**: Adds a conversation to the top-level `Favorites` group for instant cross-project switching while keeping a copy in its project folder (supports hover star icon).
    - **Pin**: Pins a conversation to the top of its own project folder.
  - **Automatic Noise Filter**: Hides internal subagent sessions (`nesting_depth > 0`) and empty `(untitled)` sessions (`step_count == 0`) by default; toggle anytime via the `...` view menu.
  - **Smart Single-Click Resume**: Clicking any conversation opens or focuses `agy --resume <id>` directly in the VS Code editor area (`TerminalLocation.Editor`), automatically setting `cwd` to that conversation's project folder and never duplicating tabs for the same conversation.
  - **Active & Open Session Tracking**: Highlights the currently focused AGY terminal (`● Active`) and background open tabs (`Open`), with an inline **Close Terminal** button and a toolbar **Locate Active Conversation** button.
  - **Project Folder Controls**: Right-click any project folder to **Pin Project**, **Hide / Unhide Project**, **Open in New Window**, or **Reveal in Explorer**; remembers each project's collapsed/expanded state across reloads.
  - **Focus & Sorting Tools**: One-click **Current Project Only** toolbar filter, **Sort by Recent / Largest Size** toggle (great for finding huge sessions to `/compact`), and Command Palette **Quick Switch Conversation** (`agyTitle.quickSwitch`).
  - **Custom Alias / Hide / Delete / Copy ID / Copy Resume Command / Preview Tooltip**: Saves local UI metadata atomically to `~/.gemini/agy-sidebar-meta.json` without modifying AGY's own database. Right-click **Delete Conversation...** safely invokes official `agy conversations clean --yes <id>` after modal confirmation. Hovering shows first-prompt preview, step count, and full path.
  - **Flicker-Free Auto-Refresh**: Watches `conversation_summaries.db` and `conversation_summaries.db-wal` (ignoring `-shm` to prevent multi-window refresh loops), debounced at 1200ms with visibility gating and SQLite cache retention.
- **Editor Title Bar Button**: One-click icon in the editor title bar to open or focus an Antigravity terminal tab.
- **Bilingual UI (i18n)**: Defaults to English and automatically switches to Simplified Chinese when VS Code's display language is Chinese.

---

## Requirements

- **OS**: **Windows 10/11, macOS, and Linux** (Windows is locally verified; macOS & Linux are verified via GitHub Actions CI)
- **VS Code**: `>= 1.94.0` (recommended `1.100+` for built-in `node:sqlite`)
- **Antigravity CLI**: Official `agy` executable on `PATH`, in standard install locations (`%LOCALAPPDATA%\agy\bin\agy.exe`, `~/.local/bin/agy`, `/opt/homebrew/bin/agy`, `/usr/local/bin/agy`), or configured via `agyTitle.agyPath`

---

## Installation

### Option 1: Install Pre-Built `.vsix` from GitHub Releases (Recommended — Universal for Win / macOS / Linux)

Download the latest `agy-title-x.x.x.vsix` from [Releases](https://github.com/Chyi1649/vscode-agy-sidebar/releases) and run:

```bash
code --install-extension ./agy-title-1.2.1.vsix --force
```

Then press `Ctrl+Shift+P` (or `Cmd+Shift+P` on macOS) in VS Code and run **`Developer: Reload Window`**.

### Option 2: Build `.vsix` Locally on Windows (no `npm` or `vsce` needed)

```powershell
.\scripts\build-vsix.ps1
code --install-extension .\agy-title-1.2.0.vsix --force
```

### Option 3: Direct Offline Copy

Copy this repository folder directly to:

- Windows: `%USERPROFILE%\.vscode\extensions\chyi1649.agy-title-1.2.0`
- macOS / Linux: `~/.vscode/extensions/chyi1649.agy-title-1.2.0`

Reload VS Code.

---

## Recommended VS Code Settings

### 1. Run CLI in Editor Tabs & Show Project Name in Windows Taskbar

Add to your VS Code `settings.json`:

```json
{
  "terminal.integrated.defaultLocation": "editor",
  "window.title": "${rootName}${separator}${activeEditorShort}${dirty}${separator}${appName}"
}
```

### 2. Enable `Shift+Enter` Multiline Input in Terminal

Add to your VS Code `keybindings.json`:

```json
[
  {
    "key": "shift+enter",
    "command": "workbench.action.terminal.sendSequence",
    "args": {
      "text": "\u001b\r"
    },
    "when": "terminalFocus"
  }
]
```

### 3. Local Proxy vs. Transparent Gateway

- **Transparent gateway / direct network**: No proxy configuration required — the extension launches `agy.exe` with an empty proxy override (`{}`).
- **Local proxy client (e.g., Clash)**: If you configure `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` under `terminal.integrated.profiles.windows` (or `profiles.osx` / `profiles.linux`) `["Antigravity (agy)"].env` in `settings.json`, the sidebar automatically inherits them when opening or resuming conversations.

---

## Security & Privacy

- **0 external npm dependencies** (pure Node.js built-ins + VS Code API)
- **0 network requests** and **0 reverse proxies**
- **Never reads or modifies API keys, tokens, or Google account credentials**
- **Never writes to AGY's own database** (`conversation_summaries.db` is opened strictly `readOnly: true`)

---

## Testing

Requires Node.js `>= 22.5`:

```powershell
node --test test/parser-and-meta.test.js
```

## License

[MIT](LICENSE)
