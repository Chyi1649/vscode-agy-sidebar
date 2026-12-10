"use strict";

const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ANSI_ESCAPE_RE = /\x1b\[[0-9;]*[A-Za-z]/g;
const CONVERSATION_LINE_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+([0-9]+(?:\.[0-9]+)?\s*[A-Za-z]+)\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?)\s+(\S+)\s*(.*)$/i;

function resolveAgyPath(configuredPath) {
  const trimmed = typeof configuredPath === "string" ? configuredPath.trim() : "";
  if (trimmed) {
    return trimmed;
  }

  const exeName = process.platform === "win32" ? "agy.exe" : "agy";
  const pathEnv = process.env.PATH || "";
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) {
      continue;
    }
    const candidate = path.join(dir, exeName);
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore inaccessible PATH entries
    }
  }

  if (process.platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const defaultWinPath = path.join(localAppData, "agy", "bin", "agy.exe");
    try {
      if (fs.existsSync(defaultWinPath) && fs.statSync(defaultWinPath).isFile()) {
        return defaultWinPath;
      }
    } catch {
      // ignore
    }
  } else {
    const posixCandidates = [
      path.join(os.homedir(), ".local", "bin", "agy"),
      "/opt/homebrew/bin/agy",
      "/usr/local/bin/agy",
    ];
    for (const candidate of posixCandidates) {
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore
      }
    }
  }

  return "agy";
}

function parseModifiedMs(modifiedStr) {
  if (!modifiedStr) {
    return 0;
  }
  const isoLike = modifiedStr.trim().replace(/\s+/, "T");
  const parsed = Date.parse(isoLike);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function parseSizeBytes(sizeStr) {
  if (typeof sizeStr !== "string") {
    return 0;
  }
  const match = /^\s*([0-9]+(?:\.[0-9]+)?)\s*([KMGT]?B)\s*$/i.exec(sizeStr);
  if (!match) {
    return 0;
  }
  const value = Number(match[1]);
  if (!Number.isFinite(value)) {
    return 0;
  }
  const unit = match[2].toUpperCase();
  const multipliers = {
    B: 1,
    KB: 1024,
    MB: 1024 * 1024,
    GB: 1024 * 1024 * 1024,
    TB: 1024 * 1024 * 1024 * 1024,
  };
  return Math.round(value * (multipliers[unit] || 1));
}

function parseConversationsOutput(stdout) {
  if (typeof stdout !== "string" || !stdout.trim()) {
    return [];
  }

  const cleaned = stdout.replace(ANSI_ESCAPE_RE, "");
  const lines = cleaned.split(/\r?\n/);
  const parsed = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) {
      continue;
    }
    const match = CONVERSATION_LINE_RE.exec(line);
    if (!match) {
      continue;
    }
    const id = match[1].toLowerCase();
    const size = match[2].replace(/\s+/g, " ").trim();
    const modified = match[3].replace(/\s+/g, " ").trim();
    const status = match[4].trim();
    const rawTitle = (match[5] || "").trim();
    const title = rawTitle || "(untitled)";

    parsed.push({
      id,
      size,
      sizeBytes: parseSizeBytes(size),
      modified,
      modifiedMs: parseModifiedMs(modified),
      status,
      title,
      _order: i,
    });
  }

  // `agy conversations list --sort age` outputs oldest first; sort newest first.
  parsed.sort((a, b) => {
    if (b.modifiedMs !== a.modifiedMs) {
      return b.modifiedMs - a.modifiedMs;
    }
    return b._order - a._order;
  });

  return parsed.map(({ _order, ...item }) => item);
}

function listConversations(options = {}) {
  const agyPath = resolveAgyPath(options.agyPath);
  const timeout = Number.isFinite(options.timeout) ? options.timeout : 15000;

  return new Promise((resolve, reject) => {
    cp.execFile(
      agyPath,
      ["conversations", "list", "--sort", "age", "--limit", "0"],
      {
        encoding: "utf8",
        timeout,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = (stderr || error.message || "").trim();
          const wrapped = new Error(
            `Failed to run "${agyPath} conversations list --sort age --limit 0": ${detail}`
          );
          wrapped.cause = error;
          wrapped.code = error.code;
          reject(wrapped);
          return;
        }
        resolve({
          agyPath,
          conversations: parseConversationsOutput(stdout),
        });
      }
    );
  });
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function deleteConversation(conversationId, options = {}) {
  const cleanId = String(conversationId || "").trim().toLowerCase();
  if (!UUID_RE.test(cleanId)) {
    return Promise.reject(new Error(`Invalid conversation ID: "${conversationId}"`));
  }
  const agyPath = resolveAgyPath(options.agyPath);
  const timeout = Number.isFinite(options.timeout) ? options.timeout : 15000;

  return new Promise((resolve, reject) => {
    cp.execFile(
      agyPath,
      ["conversations", "clean", "--yes", cleanId],
      {
        encoding: "utf8",
        timeout,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = (stderr || stdout || error.message || "").trim();
          const wrapped = new Error(
            `Failed to delete conversation "${cleanId}": ${detail}`
          );
          wrapped.cause = error;
          wrapped.code = error.code;
          reject(wrapped);
          return;
        }
        resolve({ id: cleanId, agyPath, stdout: String(stdout || "") });
      }
    );
  });
}

module.exports = {
  resolveAgyPath,
  parseModifiedMs,
  parseSizeBytes,
  parseConversationsOutput,
  listConversations,
  deleteConversation,
};
