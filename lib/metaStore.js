"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const META_VERSION = 1;

function getDefaultMetaPath() {
  return path.join(os.homedir(), ".gemini", "agy-sidebar-meta.json");
}

function createEmptyMeta() {
  return {
    version: META_VERSION,
    conversations: {},
    projects: {},
  };
}

function normalizeEntry(entry) {
  if (!entry || typeof entry !== "object") {
    return null;
  }
  const normalized = {};
  if (typeof entry.alias === "string") {
    const trimmed = entry.alias.trim();
    if (trimmed) {
      normalized.alias = trimmed;
    }
  }
  if (entry.pinned === true) {
    normalized.pinned = true;
  }
  if (entry.starred === true) {
    normalized.starred = true;
  }
  if (entry.hidden === true) {
    normalized.hidden = true;
  }
  if (Object.keys(normalized).length === 0) {
    return null;
  }
  if (typeof entry.updatedAt === "string" && entry.updatedAt.trim()) {
    normalized.updatedAt = entry.updatedAt.trim();
  }
  return normalized;
}

function normalizeProjectEntry(entry) {
  if (!entry || typeof entry !== "object") {
    return null;
  }
  const normalized = {};
  if (entry.pinned === true) {
    normalized.pinned = true;
  }
  if (entry.hidden === true) {
    normalized.hidden = true;
  }
  if (typeof entry.collapsed === "boolean") {
    normalized.collapsed = entry.collapsed;
  }
  if (Object.keys(normalized).length === 0) {
    return null;
  }
  if (typeof entry.updatedAt === "string" && entry.updatedAt.trim()) {
    normalized.updatedAt = entry.updatedAt.trim();
  }
  return normalized;
}

function normalizeProjectKey(projectKey) {
  const trimmed = String(projectKey || "").trim();
  if (!trimmed) {
    return "";
  }
  return process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
}

function normalizeMeta(raw) {
  const result = createEmptyMeta();
  if (!raw || typeof raw !== "object") {
    return result;
  }
  const source = raw.conversations;
  if (source && typeof source === "object") {
    for (const [id, entry] of Object.entries(source)) {
      const cleanId = String(id).trim().toLowerCase();
      if (!cleanId) {
        continue;
      }
      const normalized = normalizeEntry(entry);
      if (normalized) {
        result.conversations[cleanId] = normalized;
      }
    }
  }
  const projectsSource = raw.projects;
  if (projectsSource && typeof projectsSource === "object") {
    for (const [key, entry] of Object.entries(projectsSource)) {
      const cleanKey = normalizeProjectKey(key);
      if (!cleanKey) {
        continue;
      }
      const normalized = normalizeProjectEntry(entry);
      if (normalized) {
        result.projects[cleanKey] = normalized;
      }
    }
  }
  return result;
}

function loadMeta(filePath = getDefaultMetaPath()) {
  try {
    if (!fs.existsSync(filePath)) {
      return createEmptyMeta();
    }
    const text = fs.readFileSync(filePath, "utf8");
    if (!text.trim()) {
      return createEmptyMeta();
    }
    return normalizeMeta(JSON.parse(text));
  } catch {
    return createEmptyMeta();
  }
}

function saveMeta(meta, filePath = getDefaultMetaPath()) {
  const normalized = normalizeMeta(meta);
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp-${process.pid}-${Date.now()}-${Math.random()
      .toString(16)
      .slice(2, 8)}`
  );
  const content = JSON.stringify(normalized, null, 2) + "\n";

  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // ignore cleanup errors
    }
    throw err;
  }

  return normalized;
}

function updateConversationMeta(id, patch, filePath = getDefaultMetaPath()) {
  const cleanId = String(id || "").trim().toLowerCase();
  if (!cleanId) {
    throw new Error("Conversation ID is required.");
  }
  const meta = loadMeta(filePath);
  const existing = meta.conversations[cleanId] || {};
  const merged = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  };

  const normalized = normalizeEntry(merged);
  if (normalized) {
    meta.conversations[cleanId] = normalized;
  } else {
    delete meta.conversations[cleanId];
  }

  return saveMeta(meta, filePath);
}

function getConversationMeta(meta, id) {
  const cleanId = String(id || "").trim().toLowerCase();
  const entry = meta && meta.conversations ? meta.conversations[cleanId] : null;
  return {
    alias: entry && typeof entry.alias === "string" ? entry.alias : "",
    pinned: Boolean(entry && entry.pinned),
    starred: Boolean(entry && entry.starred),
    hidden: Boolean(entry && entry.hidden),
  };
}

function updateProjectMeta(projectKey, patch, filePath = getDefaultMetaPath()) {
  const cleanKey = normalizeProjectKey(projectKey);
  if (!cleanKey) {
    throw new Error("Project key is required.");
  }
  const meta = loadMeta(filePath);
  const existing = meta.projects[cleanKey] || {};
  const merged = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  };

  const normalized = normalizeProjectEntry(merged);
  if (normalized) {
    meta.projects[cleanKey] = normalized;
  } else {
    delete meta.projects[cleanKey];
  }

  return saveMeta(meta, filePath);
}

function getProjectMeta(meta, projectKey) {
  const cleanKey = normalizeProjectKey(projectKey);
  const entry = meta && meta.projects ? meta.projects[cleanKey] : null;
  return {
    pinned: Boolean(entry && entry.pinned),
    hidden: Boolean(entry && entry.hidden),
    collapsed: entry && typeof entry.collapsed === "boolean" ? entry.collapsed : null,
  };
}

function removeConversationMeta(id, filePath = getDefaultMetaPath()) {
  const cleanId = String(id || "").trim().toLowerCase();
  if (!cleanId) {
    return loadMeta(filePath);
  }
  const meta = loadMeta(filePath);
  if (!meta.conversations[cleanId]) {
    return meta;
  }
  delete meta.conversations[cleanId];
  return saveMeta(meta, filePath);
}

module.exports = {
  META_VERSION,
  getDefaultMetaPath,
  createEmptyMeta,
  loadMeta,
  saveMeta,
  updateConversationMeta,
  removeConversationMeta,
  getConversationMeta,
  updateProjectMeta,
  getProjectMeta,
};
