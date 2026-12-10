"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const vscode = require("vscode");

const {
  resolveAgyPath,
  listConversations,
  deleteConversation,
} = require("./lib/agyCli");
const { readConversationExtras } = require("./lib/localMetaReader");
const {
  loadMeta,
  updateConversationMeta,
  removeConversationMeta,
  updateProjectMeta,
} = require("./lib/metaStore");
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
  if (arg.group && arg.group.key) {
    return arg.group;
  }
  if (arg.key && arg.kind) {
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

  const syncTerminalState = () => {
    provider.setTerminalState(terminalManager.getTerminalState());
  };
  syncTerminalState();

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

  // Persist user's manual expand/collapse preference per project group
  const persistCollapseState = (element, collapsed) => {
    if (provider.getSearchQuery()) {
      return;
    }
    const group = extractGroup(element);
    if (!group || !group.key) {
      return;
    }
    try {
      updateProjectMeta(group.key, { collapsed });
    } catch {
      // ignore non-critical UI preference write errors
    }
  };

  const collapseWatcher = treeView.onDidCollapseElement((event) => {
    persistCollapseState(event.element, true);
  });

  const expandWatcher = treeView.onDidExpandElement((event) => {
    persistCollapseState(event.element, false);
  });

  const activeTerminalWatcher = vscode.window.onDidChangeActiveTerminal(() => {
    syncTerminalState();
  });

  const openTerminalWatcher = vscode.window.onDidOpenTerminal(() => {
    syncTerminalState();
  });

  const closeTerminalWatcher = vscode.window.onDidCloseTerminal(() => {
    syncTerminalState();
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

  const applyProjectMetaUpdate = (arg, patch) => {
    const group = extractGroup(arg);
    if (!group || !group.key) {
      return;
    }
    try {
      updateProjectMeta(group.key, patch);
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
    collapseWatcher,
    expandWatcher,
    activeTerminalWatcher,
    openTerminalWatcher,
    closeTerminalWatcher,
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
      syncTerminalState();
    }),

    vscode.commands.registerCommand("agyTitle.closeConversationTerminal", (arg) => {
      const conv = extractConversation(arg);
      if (!conv) {
        return;
      }
      const closed = terminalManager.closeConversationTerminal(conv.id);
      syncTerminalState();
      if (closed) {
        vscode.window.setStatusBarMessage(
          t.statusClosedTerminal(conv.displayTitle || conv.title),
          2500
        );
      }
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

    vscode.commands.registerCommand("agyTitle.openProjectInNewWindow", async (arg) => {
      const group = extractGroup(arg);
      if (!group || !group.workspacePath) {
        return;
      }
      if (!fs.existsSync(group.workspacePath)) {
        vscode.window.showWarningMessage(t.warnDirMissing(group.workspacePath));
        return;
      }
      await vscode.commands.executeCommand(
        "vscode.openFolder",
        vscode.Uri.file(group.workspacePath),
        { forceNewWindow: true }
      );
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

    vscode.commands.registerCommand("agyTitle.pinProject", (arg) => {
      applyProjectMetaUpdate(arg, { pinned: true });
    }),

    vscode.commands.registerCommand("agyTitle.unpinProject", (arg) => {
      applyProjectMetaUpdate(arg, { pinned: false });
    }),

    vscode.commands.registerCommand("agyTitle.hideProject", (arg) => {
      applyProjectMetaUpdate(arg, { hidden: true });
    }),

    vscode.commands.registerCommand("agyTitle.unhideProject", (arg) => {
      applyProjectMetaUpdate(arg, { hidden: false });
    }),

    vscode.commands.registerCommand("agyTitle.revealActiveConversation", async () => {
      syncTerminalState();
      const activeId = provider.getActiveConversationId();
      if (!activeId) {
        vscode.window.setStatusBarMessage(t.statusNoActiveSession, 2500);
        return;
      }
      const item = provider.findTreeItemForConversation(activeId);
      if (!item) {
        vscode.window.setStatusBarMessage(t.statusNoActiveSession, 2500);
        return;
      }
      await treeView.reveal(item, { select: true, focus: true, expand: true });
    }),

    vscode.commands.registerCommand("agyTitle.quickSwitch", async () => {
      const visible = provider.getVisibleConversations();
      if (visible.length === 0) {
        vscode.window.showInformationMessage(t.quickSwitchEmpty);
        return;
      }
      const activeId = provider.getActiveConversationId();
      const picks = visible.map((conv) => ({
        label: `${conv.id === activeId ? "$(terminal) " : ""}${conv.displayTitle}`,
        description: [conv.workspaceName, conv.modified, conv.size]
          .filter(Boolean)
          .join(" · "),
        detail: conv.id,
        conversation: conv,
      }));
      const selected = await vscode.window.showQuickPick(picks, {
        placeHolder: t.quickSwitchPlaceholder,
        matchOnDescription: true,
        matchOnDetail: true,
      });
      if (!selected) {
        return;
      }
      const agyPath = resolveAgyPath(getConfiguredAgyPath());
      terminalManager.openOrFocusConversation(selected.conversation, agyPath);
      syncTerminalState();
    }),

    vscode.commands.registerCommand("agyTitle.refreshConversations", async () => {
      dirtyWhileHidden = false;
      syncTerminalState();
      await provider.refresh({ force: true });
    }),

    vscode.commands.registerCommand("agyTitle.toggleCurrentProjectOnly", () => {
      const currentOnly = provider.toggleCurrentProjectOnly();
      vscode.window.setStatusBarMessage(
        currentOnly ? t.statusCurrentOnlyOn : t.statusCurrentOnlyOff,
        2500
      );
    }),

    vscode.commands.registerCommand("agyTitle.toggleGroupByProject", () => {
      const grouped = provider.toggleGroupByProject();
      vscode.window.setStatusBarMessage(
        grouped ? t.statusGrouped : t.statusFlat,
        2500
      );
    }),

    vscode.commands.registerCommand("agyTitle.toggleSortBy", () => {
      const sortBy = provider.toggleSortBy();
      vscode.window.setStatusBarMessage(
        sortBy === "size" ? t.statusSortSize : t.statusSortTime,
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
    }),

    vscode.commands.registerCommand("agyTitle.copyResumeCommand", async (arg) => {
      const conv = extractConversation(arg);
      if (!conv) {
        return;
      }
      const cmd = `agy --resume ${conv.id}`;
      await vscode.env.clipboard.writeText(cmd);
      vscode.window.setStatusBarMessage(t.statusCopiedCmd(cmd), 2500);
    }),

    vscode.commands.registerCommand("agyTitle.deleteConversation", async (arg) => {
      const conv = extractConversation(arg);
      if (!conv) {
        return;
      }
      const title = conv.displayTitle || conv.title || conv.id;
      const choice = await vscode.window.showWarningMessage(
        t.deleteConfirmTitle(title),
        { modal: true, detail: t.deleteConfirmDetail(conv) },
        t.deleteConfirmButton
      );
      if (choice !== t.deleteConfirmButton) {
        return;
      }
      try {
        terminalManager.closeConversationTerminal(conv.id);
        syncTerminalState();
        const agyPath = resolveAgyPath(getConfiguredAgyPath());
        await deleteConversation(conv.id, { agyPath });
        try {
          removeConversationMeta(conv.id);
        } catch {
          // ignore local meta cleanup errors
        }
        await provider.refresh({ force: true });
        vscode.window.setStatusBarMessage(t.statusDeleted(title), 3000);
      } catch (err) {
        vscode.window.showErrorMessage(
          t.errDeleteFailed(err && err.message ? err.message : String(err))
        );
      }
    })
  );

  // Initial load
  provider.refresh();
}

function deactivate() {}

module.exports = { activate, deactivate };
