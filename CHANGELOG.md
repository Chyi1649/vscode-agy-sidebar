# Changelog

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
