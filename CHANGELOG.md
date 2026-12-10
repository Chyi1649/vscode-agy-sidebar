# Changelog

## v1.2.1

### Added
- **Delete Conversation**: Right-click any conversation → **Delete Conversation...** with a modal confirmation dialog (showing project, size, modified time, and ID). Closes any open terminal for that conversation, invokes the official `agy conversations clean --yes <id>`, removes leftover local sidebar metadata, and refreshes the tree.

### Fixed
- **Terminal Color Preservation**: Defensively clears inherited `NO_COLOR` / `TERM=dumb` when launching AGY terminals so the TUI always renders in full color even if VS Code was started from a headless shell.

## v1.2.0

### Added
- **Cross-Platform Support (Windows / macOS / Linux)**: Removed Windows-only restriction so the single universal `.vsix` runs across Windows, macOS, and Linux.
- **macOS & Linux CLI & Proxy Support**: Auto-detects `agy` in `~/.local/bin/agy`, `/opt/homebrew/bin/agy`, and `/usr/local/bin/agy`; reads proxy env vars from `profiles.osx` / `profiles.linux` as well as `profiles.windows`; uses `ps` for terminal process lookup on POSIX.
- **3-OS GitHub Actions CI**: Matrix testing on `windows-latest`, `macos-latest`, and `ubuntu-latest`.

## v1.1.0

### Added
- **Active & Open Session Indicators**: Highlights the currently focused AGY conversation terminal (`● Active`) and open background tabs (`Open`), with an inline hover button to close open terminals and a toolbar **Locate Active Conversation** button.
- **Project Folder Management**: Right-click any project folder to **Pin Project to Top**, **Hide / Unhide Project**, or **Open Project in New Window**; automatically remembers each folder's collapsed/expanded state across VS Code reloads.
- **Current Project Only Filter**: One-click toolbar toggle to focus exclusively on the active VS Code workspace's conversations.
- **Sort by Size / Recent**: Toggle sorting between newest modified time and largest disk size (`...` menu) to spot heavy conversations for `/compact`.
- **Quick Switch Command**: Registered `Antigravity: Quick Switch Conversation` in the Command Palette (no default keybinding; bind your own shortcut if desired).
- **Copy Resume Command**: Right-click any conversation to copy `agy --resume <id>`.

## v1.0.0

### Added
- Initial Windows-only, zero-dependency, 100% local release with project-folder grouping, separate Favorites & Pinning, automatic subagent/empty session filtering, Smart CWD resume, flicker-free DB watching, and English/Simplified Chinese i18n.
