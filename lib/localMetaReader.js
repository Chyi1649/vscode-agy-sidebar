"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { fileURLToPath } = require("url");

function getDefaultCliDir() {
  return path.join(os.homedir(), ".gemini", "antigravity-cli");
}

function normalizeWorkspacePath(rawPath) {
  if (typeof rawPath !== "string") {
    return "";
  }
  let value = rawPath.trim();
  if (!value) {
    return "";
  }
  if (/^file:\/\//i.test(value)) {
    try {
      value = fileURLToPath(value);
    } catch {
      value = decodeURIComponent(value.replace(/^file:\/\/\//i, ""));
    }
  }
  value = path.normalize(value);
  // Strip trailing slash unless it is a root like "C:\" or "/"
  if (value.length > 3 || (value.length > 1 && !/^[A-Za-z]:[\\/]$/.test(value))) {
    value = value.replace(/[\\/]+$/, "");
  }
  return value;
}

function getWorkspaceName(workspacePath) {
  if (!workspacePath) {
    return "";
  }
  const base = path.basename(workspacePath);
  return base || workspacePath;
}

function getWorkspaceKey(workspacePath) {
  if (!workspacePath) {
    return "";
  }
  return process.platform === "win32" ? workspacePath.toLowerCase() : workspacePath;
}

function parseFirstWorkspaceUri(workspaceUrisRaw) {
  if (typeof workspaceUrisRaw !== "string" || !workspaceUrisRaw.trim()) {
    return "";
  }
  const trimmed = workspaceUrisRaw.trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const normalized = normalizeWorkspacePath(item);
        if (normalized) {
          return normalized;
        }
      }
      return "";
    }
    if (typeof parsed === "string") {
      return normalizeWorkspacePath(parsed);
    }
  } catch {
    // Fallback if stored as a raw URI string
    return normalizeWorkspacePath(trimmed);
  }
  return "";
}

function readFromSummariesDb(dbPath) {
  if (!fs.existsSync(dbPath)) {
    return null;
  }

  let DatabaseSync;
  try {
    ({ DatabaseSync } = require("node:sqlite"));
  } catch {
    return null;
  }

  const map = new Map();
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true, timeout: 1500 });
    const rows = db
      .prepare(
        `SELECT conversation_id, title, preview, step_count, workspace_uris,
                parent_conversation_id, nesting_depth
         FROM conversation_summaries`
      )
      .all();

    for (const row of rows) {
      const id = String(row.conversation_id || "").trim().toLowerCase();
      if (!id) {
        continue;
      }
      const workspacePath = parseFirstWorkspaceUri(row.workspace_uris);
      const stepCount = Number.isFinite(Number(row.step_count))
        ? Number(row.step_count)
        : null;
      const nestingDepth = Number.isFinite(Number(row.nesting_depth))
        ? Number(row.nesting_depth)
        : 0;
      const parentConversationId = String(row.parent_conversation_id || "").trim();
      const preview = typeof row.preview === "string" ? row.preview.trim() : "";

      map.set(id, {
        workspacePath,
        workspaceName: getWorkspaceName(workspacePath),
        workspaceKey: getWorkspaceKey(workspacePath),
        preview,
        stepCount,
        isSubagent: nestingDepth > 0 || Boolean(parentConversationId),
        parentConversationId,
        nestingDepth,
      });
    }
    return map;
  } catch {
    return null;
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

function readFromHistoryJsonl(historyPath) {
  const map = new Map();
  if (!fs.existsSync(historyPath)) {
    return map;
  }
  try {
    const content = fs.readFileSync(historyPath, "utf8");
    const lines = content.split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) {
        continue;
      }
      try {
        const obj = JSON.parse(line);
        const id = String(obj.conversationId || "").trim().toLowerCase();
        if (!id) {
          continue;
        }
        const existing = map.get(id);
        const workspacePath = normalizeWorkspacePath(obj.workspace || "");
        const display = typeof obj.display === "string" ? obj.display.trim() : "";
        if (!existing) {
          map.set(id, {
            workspacePath,
            workspaceName: getWorkspaceName(workspacePath),
            workspaceKey: getWorkspaceKey(workspacePath),
            preview: display,
            stepCount: null,
            isSubagent: false,
            parentConversationId: "",
            nestingDepth: 0,
          });
        } else {
          if (!existing.workspacePath && workspacePath) {
            existing.workspacePath = workspacePath;
            existing.workspaceName = getWorkspaceName(workspacePath);
            existing.workspaceKey = getWorkspaceKey(workspacePath);
          }
          if (!existing.preview && display) {
            existing.preview = display;
          }
        }
      } catch {
        // ignore malformed lines
      }
    }
  } catch {
    // ignore read errors
  }
  return map;
}

function readConversationExtras(options = {}) {
  const cliDir = options.cliDir || getDefaultCliDir();
  const dbPath = options.dbPath || path.join(cliDir, "conversation_summaries.db");
  const historyPath = options.historyPath || path.join(cliDir, "history.jsonl");
  const previousExtras =
    options.previousExtras instanceof Map ? options.previousExtras : null;
  const previousSource =
    typeof options.previousSource === "string" ? options.previousSource : "";

  const fromDb = readFromSummariesDb(dbPath);
  if (fromDb) {
    return { source: "sqlite", extras: fromDb, stale: false };
  }
  // Retain last good SQLite metadata on transient lock/read failures so
  // filtered subagents or empty sessions never flicker back into view.
  if (previousSource === "sqlite" && previousExtras && previousExtras.size > 0) {
    return { source: "sqlite", extras: previousExtras, stale: true };
  }
  const fromHistory = readFromHistoryJsonl(historyPath);
  return { source: "history", extras: fromHistory, stale: false };
}

module.exports = {
  getDefaultCliDir,
  normalizeWorkspacePath,
  getWorkspaceName,
  getWorkspaceKey,
  parseFirstWorkspaceUri,
  readFromSummariesDb,
  readFromHistoryJsonl,
  readConversationExtras,
};
