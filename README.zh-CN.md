[English](README.md) | **简体中文**

# vscode-agy-sidebar

[![Platform: Windows | macOS | Linux](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-0078D6.svg)](#运行环境)
[![Dependencies: Zero](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#安全与隐私承诺)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

一款支持 **Windows / macOS / Linux** 的轻量级、**0 外部依赖、100% 纯本地** VS Code 扩展，将官方 **Antigravity (`agy`) CLI** 改造成类似 Codex 桌面端的左侧常驻对话侧边栏 + 编辑区独立终端工作流，告别手敲 `/resume`。

> **免责声明**：本项目为非官方社区开源工具，与 Google 或 Google Antigravity 官方无任何隶属或背书关系。

![主界面效果](docs/showcase-main.jpg)

![细节功能与任务栏对比](docs/showcase-details.jpg)

---

## 核心功能

- **左侧常驻对话列表（`Antigravity` → `Conversations`）**：
  - 调用本地官方 `agy conversations list --sort age --limit 0`，按修改时间倒序展示全部对话。
  - **按项目文件夹自动分组**：严格只读解析 `~/.gemini/antigravity-cli/conversation_summaries.db`（优先使用 Node 内置 `node:sqlite`，不可用时自动降级读 `history.jsonl`），当前打开的 VS Code 工作区自动置顶高亮，支持一键切换 **按项目分组 / 按时间平铺**。
  - **收藏与置顶分离**：
    - **收藏（Star）**：加入顶部独立 `收藏` 分组方便跨项目秒切，同时在原项目文件夹内保留一份（支持悬停一键点星）。
    - **置顶（Pin）**：将对话固定在所属项目文件夹顶部。
  - **自动去噪**：默认隐藏内部子代理会话（`nesting_depth > 0`）与空 `(untitled)` 会话（`step_count == 0`），可随时在右上角 `...` 菜单一键切换显示。
  - **单击按所属项目恢复（Smart CWD）**：单击任意对话即在 VS Code 编辑区打开/聚焦 `agy --resume <id>`，自动切换到该对话所属项目目录，同一对话绝不重复开标签。
  - **当前会话高亮与已打开状态**：实时标记当前正在聚焦的 AGY 终端（`● 当前`）及后台已打开标签（`已打开`），支持悬停一键关闭终端与工具栏**定位当前对话**。
  - **项目文件夹管理**：右键项目文件夹支持**置顶项目**、**隐藏/取消隐藏项目**、**在新窗口打开项目**、**在资源管理器中显示**，并自动记住每个项目的折叠/展开状态。
  - **专注模式与排序切换**：工具栏支持一键**只看当前项目**，`...` 菜单支持切换**按时间 / 按体积大小**排序，同时在命令面板注册了**快速切换对话**（`agyTitle.quickSwitch`，可按需自绑快捷键）。
  - **自定义别名 / 隐藏 / 删除 / 复制 ID / 复制恢复命令 / 摘要预览**：扩展状态原子保存在 `~/.gemini/agy-sidebar-meta.json`，绝不修改 AGY 自身数据库；右键**删除对话...**经弹窗二次确认后调用官方 `agy conversations clean --yes <id>` 安全删除并清理残留元数据；悬停可预览首条消息摘要、步数与完整项目路径。
  - **防抖自动刷新**：仅监听 `conversation_summaries.db` 与 `conversation_summaries.db-wal`（排除 `-shm` 防止多窗口刷新风暴），1200ms 防抖 + 可见性门控 + SQLite 缓存保护，杜绝列表闪动。
- **编辑区右上角按钮**：一键聚焦或打开 Antigravity 终端标签页。
- **自动中英文适配**：默认英文界面，VS Code 为中文界面时自动显示简体中文。

---

## 运行环境

- **操作系统**：**Windows 10/11、macOS、Linux**（Windows 已实机验收；macOS 与 Linux 已通过 GitHub Actions 三端矩阵 CI 测试）
- **VS Code**：`>= 1.94.0`（推荐 `1.100+`，内置 `node:sqlite`）
- **Antigravity CLI**：已安装官方 `agy`（位于 `PATH`、默认路径 `%LOCALAPPDATA%\agy\bin\agy.exe` / `~/.local/bin/agy` / `/opt/homebrew/bin/agy` / `/usr/local/bin/agy`，或在设置中指定 `agyTitle.agyPath`）

---

## 安装方式

### 方式一：从 GitHub Releases 下载通用 `.vsix` 安装（推荐，三端通用）

前往 [Releases](https://github.com/Chyi1649/vscode-agy-sidebar/releases) 下载 `agy-title-1.2.0.vsix`，在终端执行：

```bash
code --install-extension ./agy-title-1.2.1.vsix --force
```

随后在 VS Code 中按 `Ctrl+Shift+P`（macOS 为 `Cmd+Shift+P`）执行 **`Developer: Reload Window`**。

### 方式二：在 Windows 本地纯 PowerShell 打包 `.vsix`（无需 npm / vsce）

```powershell
.\scripts\build-vsix.ps1
code --install-extension .\agy-title-1.2.0.vsix --force
```

### 方式三：直接离线复制目录

将本仓库目录直接复制到：

- Windows：`%USERPROFILE%\.vscode\extensions\chyi1649.agy-title-1.2.0`
- macOS / Linux：`~/.vscode/extensions/chyi1649.agy-title-1.2.0`

重载 VS Code 即可。

---

## 推荐 VS Code 配置（完整桌面端体验）

### 1. 编辑区独立标签运行 CLI + 任务栏按项目名区分多窗口

在 VS Code `settings.json` 中添加：

```json
{
  "terminal.integrated.defaultLocation": "editor",
  "window.title": "${rootName}${separator}${activeEditorShort}${dirty}${separator}${appName}"
}
```

### 2. 开启终端 `Shift+Enter` 多行换行

在 VS Code `keybindings.json` 中添加：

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

### 3. 本机代理与独立透明网关兼容

- **已配置独立透明网关 / 直连网络的机器**：无需配置任何代理，扩展默认传入空环境变量 `{}`。
- **使用本机代理客户端（如 Clash）的机器**：在 `settings.json` 的 `terminal.integrated.profiles.windows`（macOS 为 `profiles.osx`，Linux 为 `profiles.linux`）的 `["Antigravity (agy)"].env` 中配置 `HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY`，侧边栏新建或恢复对话时会自动继承。

---

## 安全与隐私承诺

- **0 外部 npm 依赖**（纯 Node.js 内置模块 + VS Code API）
- **0 网络请求、0 反向代理**
- **不读取、不触碰任何 API Key 或 Google 账号凭据**
- **绝不写入 AGY 数据库**（`conversation_summaries.db` 严格以 `readOnly: true` 打开）

---

## 运行测试

需要 Node.js `>= 22.5`：

```powershell
node --test test/parser-and-meta.test.js
```

## 开源协议

[MIT](LICENSE)
