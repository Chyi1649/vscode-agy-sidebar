"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const vscode = require("vscode");

const { resolveAgyPath, listConversations } = require("./lib/agyCli");
const { readConversationExtras } = require("./lib/localMetaReader");
const { loadMeta, updateConversationMeta } = require("./lib/metaStore");
const { getStrings } = require("./lib/i18n");
const {
  openOrFocusAgy,
  ConversationTerminalManager,
} = require("./lib/terminalManager");
const { createConversationTreeProvider } = require("./lib/conversationTree");

const VIEW_ID = "agySidebar.conversations";
const WATCH_DEBOUNCE_MS = 1200;
const WATCHED_DB_FILES = new Set([
  "conversation_summaries.db",
  "conversation_summaries.db-wal",
]);

function getConfiguredAgyPath() {
  return vscode.workspace.getConfiguration("agyTitle").get("agyPath", "");
}

function extractConversation(arg) {
  if (!arg) {
    return null;
  }
  if (arg.conversation && arg.conversation.id) {
    return arg.conversation;
  }
  if (arg.id && arg.nodeKind !== "group") {
    return arg;
  }
  return null;
}

function extractGroup(arg) {
  if (!arg) {
    return null;
  }
  if (arg.group && arg.group.workspacePath) {
    return arg.group;
  }
  if (arg.workspacePath && arg.kind === "project") {
    return arg;
  }
  return null;
}

function createDbWatcher(onChange) {
  const cliDir = path.join(os.homedir(), ".gemini", "antigravity-cli");
  let watcher = null;
  let timer = null;

  const scheduleRefresh = () => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, WATCH_DEBOUNCE_MS);
  };

  try {
    if (fs.existsSync(cliDir)) {
      watcher = fs.watch(cliDir, { persistent: false }, (_eventType, filename) => {
        const name = typeof filename === "string" ? filename.toLowerCase() : "";
        // Ignore conversation_summaries.db-shm and unrelated CLI files to prevent
        // multi-window read-triggered refresh feedback loops.
        if (WATCHED_DB_FILES.has(name)) {
          scheduleRefresh();
        }
      });
      watcher.on("error", () => {
        // Ignore transient watcher errors on Windows
      });
    }
  } catch {
    // Directory may not exist yet on a fresh machine; manual refresh still works.
  }

  return {
    dispose() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (watcher) {
        try {
          watcher.close();
        } catch {
          // ignore
        }
        watcher = null;
      }
    },
  };
}

function activate(context) {
  const t = getStrings(vscode.env.language);
  const terminalManager = new ConversationTerminalManager();
  const provider = createConversationTreeProvider(vscode, {
    listConversations,
    readConversationExtras,
    loadMeta,
    getConfiguredAgyPath,
    strings: t,
  });

  const treeView = vscode.window.createTreeView(VIEW_ID, {
    treeDataProvider: provider,
    showCollapseAll: true,
  });
  provider.attachTreeView(treeView);

  const setSearchContext = (query) => {
    vscode.commands.executeCommand(
      "setContext",
      "agySidebar.hasSearchFilter",
      Boolean(query && query.trim())
    );
  };
  setSearchContext("");

  let dirtyWhileHidden = false;
  const dbWatcher = createDbWatcher(() => {
    if (treeView.visible) {
      provider.refresh();
    } else {
      dirtyWhileHidden = true;
    }
  });

  const visibilityWatcher = treeView.onDidChangeVisibility((event) => {
    if (event.visible && dirtyWhileHidden) {
      dirtyWhileHidden = false;
      provider.refresh();
    }
  });

  const configWatcher = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("agyTitle.agyPath")) {
      provider.refresh();
    }
  });

  const workspaceWatcher = vscode.workspace.onDidChangeWorkspaceFolders(() => {
    provider.reloadMetaOnly();
  });

  const applyMetaUpdate = (arg, patch) => {
    const conv = extractConversation(arg);
    if (!conv) {
      return;
    }
    try {
      updateConversationMeta(conv.id, patch);
      provider.reloadMetaOnly();
    } catch (err) {
      vscode.window.showErrorMessage(
        t.errSaveMeta(err && err.message ? err.message : String(err))
      );
    }
  };

  context.subscriptions.push(
    terminalManager,
    provider,
    treeView,
    dbWatcher,
    visibilityWatcher,
    configWatcher,
    workspaceWatcher,

    // Editor title bar button
    vscode.commands.registerCommand("agyTitle.open", openOrFocusAgy),

    // Open or focus conversation in its project directory
    vscode.commands.registerCommand("agyTitle.openConversation", (arg) => {
      const conv = extractConversation(arg);
      if (!conv) {
        return;
      }
      const agyPath = resolveAgyPath(getConfiguredAgyPath());
      terminalManager.openOrFocusConversation(conv, agyPath);
    }),

    vscode.commands.registerCommand("agyTitle.newConversation", () => {
      const agyPath = resolveAgyPath(getConfiguredAgyPath());
      terminalManager.openNewConversation(agyPath);
    }),

    vscode.commands.registerCommand("agyTitle.newConversationInProject", (arg) => {
      const group = extractGroup(arg);
      const agyPath = resolveAgyPath(getConfiguredAgyPath());
      terminalManager.openNewConversation(agyPath, group ? group.workspacePath : "");
    }),

    vscode.commands.registerCommand("agyTitle.revealProjectInExplorer", async (arg) => {
      const group = extractGroup(arg);
      if (!group || !group.workspacePath) {
        return;
      }
      if (!fs.existsSync(group.workspacePath)) {
        vscode.window.showWarningMessage(t.warnDirMissing(group.workspacePath));
        return;
      }
      await vscode.commands.executeCommand(
        "revealFileInOS",
        vscode.Uri.file(group.workspacePath)
      );
    }),

    vscode.commands.registerCommand("agyTitle.refreshConversations", async () => {
      dirtyWhileHidden = false;
      await provider.refresh({ force: true });
    }),

    vscode.commands.registerCommand("agyTitle.toggleGroupByProject", () => {
      const grouped = provider.toggleGroupByProject();
      vscode.window.setStatusBarMessage(
        grouped ? t.statusGrouped : t.statusFlat,
        2500
      );
    }),

    vscode.commands.registerCommand("agyTitle.searchConversations", async () => {
      const input = await vscode.window.showInputBox({
        prompt: t.searchPrompt,
        placeHolder: t.searchPlaceholder,
        value: provider.getSearchQuery(),
      });
      if (input === undefined) {
        return;
      }
      provider.setSearchQuery(input);
      setSearchContext(input);
    }),

    vscode.commands.registerCommand("agyTitle.clearSearch", () => {
      provider.setSearchQuery("");
      setSearchContext("");
    }),

    vscode.commands.registerCommand("agyTitle.toggleShowNoise", () => {
      const showing = provider.toggleShowNoise();
      vscode.window.setStatusBarMessage(
        showing ? t.statusShowNoise : t.statusHideNoise,
        2500
      );
    }),

    vscode.commands.registerCommand("agyTitle.toggleShowHidden", () => {
      const showing = provider.toggleShowHidden();
      vscode.window.setStatusBarMessage(
        showing ? t.statusShowHidden : t.statusHideHidden,
        2500
      );
    }),

    vscode.commands.registerCommand("agyTitle.renameConversation", async (arg) => {
      const conv = extractConversation(arg);
      if (!conv) {
        return;
      }
      const input = await vscode.window.showInputBox({
        prompt: t.renamePrompt,
        placeHolder: conv.title || "(untitled)",
        value: conv.alias || conv.title || "",
      });
      if (input === undefined) {
        return;
      }
      applyMetaUpdate(conv, { alias: input.trim() });
    }),

    vscode.commands.registerCommand("agyTitle.starConversation", (arg) => {
      applyMetaUpdate(arg, { starred: true });
    }),

    vscode.commands.registerCommand("agyTitle.unstarConversation", (arg) => {
      applyMetaUpdate(arg, { starred: false });
    }),

    vscode.commands.registerCommand("agyTitle.pinConversation", (arg) => {
      applyMetaUpdate(arg, { pinned: true });
    }),

    vscode.commands.registerCommand("agyTitle.unpinConversation", (arg) => {
      applyMetaUpdate(arg, { pinned: false });
    }),

    vscode.commands.registerCommand("agyTitle.hideConversation", (arg) => {
      applyMetaUpdate(arg, { hidden: true });
    }),

    vscode.commands.registerCommand("agyTitle.unhideConversation", (arg) => {
      applyMetaUpdate(arg, { hidden: false });
    }),

    vscode.commands.registerCommand("agyTitle.copyConversationId", async (arg) => {
      const conv = extractConversation(arg);
      if (!conv) {
        return;
      }
      await vscode.env.clipboard.writeText(conv.id);
      vscode.window.setStatusBarMessage(t.statusCopiedId(conv.id), 2500);
    })
  );

  // Initial load
  provider.refresh();
}

function deactivate() {}

module.exports = { activate, deactivate };
