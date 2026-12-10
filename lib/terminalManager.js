"use strict";

const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vscode = require("vscode");

const PROFILE_NAME = "Antigravity (agy)";

function getProfileSettingKey(platform = process.platform) {
  if (platform === "win32") {
    return "profiles.windows";
  }
  if (platform === "darwin") {
    return "profiles.osx";
  }
  return "profiles.linux";
}

function getAgyProxyEnv() {
  const profileKey = getProfileSettingKey();
  const profiles = vscode.workspace
    .getConfiguration("terminal.integrated")
    .inspect(profileKey)?.globalValue;
  const profileEnv = profiles?.[PROFILE_NAME]?.env;
  const proxyEnv = {};
  for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"]) {
    const value = profileEnv?.[name];
    if (typeof value === "string" || value === null) {
      proxyEnv[name] = value;
    }
  }
  // Defensively strip inherited NO_COLOR / TERM=dumb (e.g. if VS Code was
  // launched from a headless CLI shell) so AGY TUI always renders in color.
  if (process.env.NO_COLOR) {
    proxyEnv.NO_COLOR = null;
  }
  if (process.env.TERM === "dumb") {
    proxyEnv.TERM = null;
  }
  return proxyEnv;
}

function isExited(terminal) {
  return Boolean(terminal && terminal.exitStatus);
}

function nameIsAgyTab(name) {
  return name === PROFILE_NAME || name === "agy";
}

function agyProcessNear(pid) {
  const safePid = Number(pid);
  if (!Number.isInteger(safePid) || safePid <= 0) {
    return false;
  }
  if (process.platform !== "win32") {
    try {
      const out = cp
        .execFileSync("ps", ["-p", String(safePid), "-o", "comm="], {
          encoding: "utf8",
          timeout: 2000,
        })
        .trim();
      if (path.basename(out) === "agy") {
        return true;
      }
      const children = cp
        .execFileSync("ps", ["-eo", "ppid=,comm="], {
          encoding: "utf8",
          timeout: 2000,
        })
        .split(/\r?\n/);
      for (const line of children) {
        const match = /^\s*(\d+)\s+(.+)$/.exec(line);
        if (match && Number(match[1]) === safePid && path.basename(match[2].trim()) === "agy") {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  }
  const script = [
    `$target = ${safePid}`,
    "$names = New-Object System.Collections.Generic.List[string]",
    "$self = Get-CimInstance Win32_Process -Filter \"ProcessId=$target\"",
    "if ($self) {",
    "  $names.Add([string]$self.Name)",
    "  if ($self.ParentProcessId) {",
    "    $parent = Get-CimInstance Win32_Process -Filter \"ProcessId=$($self.ParentProcessId)\"",
    "    if ($parent) { $names.Add([string]$parent.Name) }",
    "  }",
    "}",
    "Get-CimInstance Win32_Process -Filter \"ParentProcessId=$target\" | ForEach-Object { $names.Add([string]$_.Name) }",
    "if ($names -contains 'agy.exe') { 'yes' } else { 'no' }",
  ].join("; ");
  try {
    const out = cp
      .execFileSync(
        "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", script],
        { encoding: "utf8", timeout: 4000, windowsHide: true }
      )
      .trim();
    return out.split(/\r?\n/).pop() === "yes";
  } catch {
    return false;
  }
}

async function findLiveAgyTerminal() {
  const live = vscode.window.terminals.filter((terminal) => !isExited(terminal));
  const byName = live.find((terminal) => nameIsAgyTab(terminal.name));
  if (byName) {
    return byName;
  }
  for (const terminal of live) {
    try {
      const pid = await terminal.processId;
      if (agyProcessNear(pid)) {
        return terminal;
      }
    } catch {
      // ignore terminals that do not expose a pid
    }
  }
  return undefined;
}

async function openOrFocusAgy() {
  const existing = await findLiveAgyTerminal();
  if (existing) {
    existing.show(false);
    return;
  }
  await vscode.commands.executeCommand("workbench.action.terminal.newWithProfile", {
    profileName: PROFILE_NAME,
    location: "editor",
  });
}

function isExistingDirectory(dirPath) {
  if (typeof dirPath !== "string" || !dirPath.trim()) {
    return false;
  }
  try {
    return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function resolveTerminalCwd(preferredPath) {
  if (isExistingDirectory(preferredPath)) {
    return preferredPath;
  }
  const folders = vscode.workspace.workspaceFolders;
  if (folders && folders.length > 0 && folders[0].uri && folders[0].uri.fsPath) {
    return folders[0].uri.fsPath;
  }
  return os.homedir();
}

function formatTerminalName(title, id) {
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (!cleanTitle || cleanTitle === "(untitled)") {
    return `AGY: ${String(id || "").slice(0, 8)}`;
  }
  const maxLen = 28;
  const shortened =
    cleanTitle.length > maxLen ? `${cleanTitle.slice(0, maxLen - 1)}…` : cleanTitle;
  return `AGY: ${shortened}`;
}

function extractConversationIdFromTerminal(terminal) {
  if (!terminal || isExited(terminal)) {
    return "";
  }
  const opts = terminal.creationOptions;
  if (!opts || !Array.isArray(opts.shellArgs)) {
    return "";
  }
  const args = opts.shellArgs.map((arg) => String(arg));
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i].toLowerCase();
    if (
      (flag === "--resume" || flag === "--conversation" || flag === "-r") &&
      args[i + 1]
    ) {
      return args[i + 1].trim().toLowerCase();
    }
    if (flag.startsWith("--resume=")) {
      return flag.slice("--resume=".length).trim().toLowerCase();
    }
    if (flag.startsWith("--conversation=")) {
      return flag.slice("--conversation=".length).trim().toLowerCase();
    }
  }
  return "";
}

function terminalMatchesConversationId(terminal, conversationId) {
  const extracted = extractConversationIdFromTerminal(terminal);
  return Boolean(extracted) && extracted === String(conversationId || "").toLowerCase();
}

class ConversationTerminalManager {
  constructor() {
    this._byConversationId = new Map();
    this._closeListener = vscode.window.onDidCloseTerminal((closed) => {
      for (const [id, term] of this._byConversationId.entries()) {
        if (term === closed) {
          this._byConversationId.delete(id);
        }
      }
    });
  }

  findExistingTerminal(conversationId, proxyEnv) {
    const cleanId = String(conversationId || "").trim().toLowerCase();
    if (!cleanId) {
      return undefined;
    }

    const proxyEntries = Object.entries(proxyEnv);
    const hasCurrentProxyEnv = (terminal) => proxyEntries.every(
      ([name, value]) => terminal.creationOptions?.env?.[name] === value
    );
    const tracked = this._byConversationId.get(cleanId);
    if (
      tracked && !isExited(tracked) && vscode.window.terminals.includes(tracked) &&
      hasCurrentProxyEnv(tracked)
    ) {
      return tracked;
    }
    if (tracked) {
      this._byConversationId.delete(cleanId);
    }

    for (const terminal of vscode.window.terminals) {
      if (terminalMatchesConversationId(terminal, cleanId) && hasCurrentProxyEnv(terminal)) {
        this._byConversationId.set(cleanId, terminal);
        return terminal;
      }
    }

    return undefined;
  }

  openOrFocusConversation(conversation, agyPath) {
    if (!conversation || !conversation.id) {
      return undefined;
    }
    const cleanId = String(conversation.id).trim().toLowerCase();
    const proxyEnv = getAgyProxyEnv();
    const existing = this.findExistingTerminal(cleanId, proxyEnv);
    if (existing) {
      existing.show(false);
      return existing;
    }

    const title = conversation.displayTitle || conversation.title;
    const terminal = vscode.window.createTerminal({
      name: formatTerminalName(title, cleanId),
      shellPath: agyPath,
      shellArgs: ["--resume", cleanId],
      cwd: resolveTerminalCwd(conversation.workspacePath),
      env: proxyEnv,
      location: vscode.TerminalLocation.Editor,
    });
    this._byConversationId.set(cleanId, terminal);
    terminal.show(false);
    return terminal;
  }

  openNewConversation(agyPath, workspacePath) {
    const cwd = resolveTerminalCwd(workspacePath);
    const folderName = workspacePath ? path.basename(workspacePath) : "";
    const name = folderName ? `AGY: ${folderName} (New)` : "AGY: New Conversation";
    const terminal = vscode.window.createTerminal({
      name,
      shellPath: agyPath,
      shellArgs: [],
      cwd,
      env: getAgyProxyEnv(),
      location: vscode.TerminalLocation.Editor,
    });
    terminal.show(false);
    return terminal;
  }

  getConversationIdForTerminal(terminal) {
    if (!terminal || isExited(terminal)) {
      return "";
    }
    for (const [id, term] of this._byConversationId.entries()) {
      if (term === terminal) {
        return id;
      }
    }
    return extractConversationIdFromTerminal(terminal);
  }

  getTerminalState() {
    const openConversationIds = new Set();
    for (const terminal of vscode.window.terminals) {
      const id = this.getConversationIdForTerminal(terminal);
      if (id) {
        openConversationIds.add(id);
      }
    }
    const activeConversationId = this.getConversationIdForTerminal(
      vscode.window.activeTerminal
    );
    return { activeConversationId, openConversationIds };
  }

  closeConversationTerminal(conversationId) {
    const cleanId = String(conversationId || "").trim().toLowerCase();
    if (!cleanId) {
      return false;
    }
    let closedAny = false;
    const tracked = this._byConversationId.get(cleanId);
    if (tracked && !isExited(tracked)) {
      tracked.dispose();
      closedAny = true;
    }
    this._byConversationId.delete(cleanId);
    for (const terminal of vscode.window.terminals) {
      if (terminalMatchesConversationId(terminal, cleanId)) {
        terminal.dispose();
        closedAny = true;
      }
    }
    return closedAny;
  }

  dispose() {
    this._closeListener.dispose();
    this._byConversationId.clear();
  }
}

module.exports = {
  PROFILE_NAME,
  getProfileSettingKey,
  openOrFocusAgy,
  resolveTerminalCwd,
  formatTerminalName,
  extractConversationIdFromTerminal,
  terminalMatchesConversationId,
  ConversationTerminalManager,
};
