"use strict";

const { getConversationMeta, getProjectMeta } = require("./metaStore");
const { getWorkspaceKey, normalizeWorkspacePath } = require("./localMetaReader");
const { EN } = require("./i18n");

const FAVORITES_KEY = "__favorites__";
const UNASSIGNED_KEY = "__unassigned__";

function formatShortTime(modified, referenceYear = new Date().getFullYear()) {
  if (typeof modified !== "string" || !modified.trim()) {
    return "";
  }
  const trimmed = modified.trim();
  const yearPrefix = `${referenceYear}-`;
  if (trimmed.startsWith(yearPrefix)) {
    return trimmed.slice(yearPrefix.length);
  }
  return trimmed;
}

function truncateText(text, maxLen = 180) {
  if (typeof text !== "string") {
    return "";
  }
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLen) {
    return singleLine;
  }
  return `${singleLine.slice(0, maxLen - 1)}…`;
}

function isNoiseConversation(conv) {
  if (!conv) {
    return false;
  }
  if (conv.pinned || conv.starred || conv.alias) {
    return false;
  }
  if (conv.isSubagent) {
    return true;
  }
  const isUntitled = !conv.title || conv.title === "(untitled)";
  if (isUntitled && conv.stepCount === 0) {
    return true;
  }
  return false;
}

function enrichConversations(conversations, meta, extrasMap) {
  const extras = extrasMap instanceof Map ? extrasMap : new Map();
  return (Array.isArray(conversations) ? conversations : []).map((conv) => {
    const itemMeta = getConversationMeta(meta, conv.id);
    const extra = extras.get(conv.id) || {};
    const displayTitle = itemMeta.alias || conv.title || "(untitled)";

    const enriched = {
      ...conv,
      sizeBytes: typeof conv.sizeBytes === "number" ? conv.sizeBytes : 0,
      alias: itemMeta.alias,
      pinned: itemMeta.pinned,
      starred: itemMeta.starred,
      hidden: itemMeta.hidden,
      displayTitle,
      workspacePath: extra.workspacePath || "",
      workspaceName: extra.workspaceName || "",
      workspaceKey: extra.workspaceKey || "",
      preview: extra.preview || "",
      stepCount: extra.stepCount !== undefined ? extra.stepCount : null,
      isSubagent: Boolean(extra.isSubagent),
    };
    enriched.isNoise = isNoiseConversation(enriched);
    return enriched;
  });
}

function compareConversations(a, b, sortBy = "time") {
  if (a.pinned !== b.pinned) {
    return a.pinned ? -1 : 1;
  }
  if (sortBy === "size") {
    if ((b.sizeBytes || 0) !== (a.sizeBytes || 0)) {
      return (b.sizeBytes || 0) - (a.sizeBytes || 0);
    }
  }
  if ((b.modifiedMs || 0) !== (a.modifiedMs || 0)) {
    return (b.modifiedMs || 0) - (a.modifiedMs || 0);
  }
  return 0;
}

function buildVisibleConversations(conversations, meta, extrasMap, options = {}) {
  let resolvedExtras = extrasMap;
  let resolvedOptions = options;
  if (extrasMap && !(extrasMap instanceof Map)) {
    resolvedOptions = extrasMap;
    resolvedExtras = new Map();
  }

  const searchQuery =
    typeof resolvedOptions.searchQuery === "string"
      ? resolvedOptions.searchQuery.trim().toLowerCase()
      : "";
  const showHidden = Boolean(resolvedOptions.showHidden);
  const showNoise = Boolean(resolvedOptions.showNoise);
  const sortBy = resolvedOptions.sortBy === "size" ? "size" : "time";
  const currentProjectOnly = Boolean(resolvedOptions.currentProjectOnly);
  const activeWorkspaceKeys =
    resolvedOptions.activeWorkspaceKeys instanceof Set
      ? resolvedOptions.activeWorkspaceKeys
      : new Set(
          Array.isArray(resolvedOptions.activeWorkspaceKeys)
            ? resolvedOptions.activeWorkspaceKeys
            : []
        );

  const enriched = enrichConversations(conversations, meta, resolvedExtras);

  const filtered = enriched.filter((item) => {
    if (item.hidden && !showHidden) {
      return false;
    }
    if (item.isNoise && !showNoise) {
      return false;
    }
    if (currentProjectOnly && activeWorkspaceKeys.size > 0) {
      if (!item.workspaceKey || !activeWorkspaceKeys.has(item.workspaceKey)) {
        return false;
      }
    }
    if (!showHidden && item.workspaceKey) {
      const projMeta = getProjectMeta(meta, item.workspaceKey);
      if (projMeta.hidden) {
        return false;
      }
    }
    if (!searchQuery) {
      return true;
    }
    const haystack = [
      item.alias,
      item.title,
      item.workspaceName,
      item.workspacePath,
      item.id,
    ]
      .join("\n")
      .toLowerCase();
    return haystack.includes(searchQuery);
  });

  filtered.sort((a, b) => compareConversations(a, b, sortBy));
  return filtered;
}

function buildGroupedTree(visibleConversations, options = {}) {
  const strings = options.strings || EN;
  const meta = options.meta || null;
  const sortBy = options.sortBy === "size" ? "size" : "time";
  const activeWorkspaceKeys =
    options.activeWorkspaceKeys instanceof Set
      ? options.activeWorkspaceKeys
      : new Set(
          Array.isArray(options.activeWorkspaceKeys)
            ? options.activeWorkspaceKeys
            : []
        );

  const items = Array.isArray(visibleConversations) ? visibleConversations : [];
  const groups = [];

  // 1. Top-level Favorites group (originals also remain in project folders)
  const starredItems = items.filter((item) => item.starred);
  if (starredItems.length > 0) {
    starredItems.sort((a, b) => compareConversations(a, b, sortBy));
    const favMeta = getProjectMeta(meta, FAVORITES_KEY);
    groups.push({
      kind: "favorites",
      key: FAVORITES_KEY,
      label: strings.favoritesGroup,
      workspacePath: "",
      isCurrentWorkspace: false,
      projectPinned: false,
      projectHidden: false,
      collapsed: favMeta.collapsed,
      latestModifiedMs: starredItems[0].modifiedMs || 0,
      totalSizeBytes: starredItems.reduce((sum, x) => sum + (x.sizeBytes || 0), 0),
      items: starredItems,
    });
  }

  // 2. Group all visible conversations by project folder
  const byFolder = new Map();
  for (const item of items) {
    const key = item.workspaceKey || UNASSIGNED_KEY;
    if (!byFolder.has(key)) {
      const isUnassigned = key === UNASSIGNED_KEY;
      const projMeta = getProjectMeta(meta, key);
      byFolder.set(key, {
        kind: isUnassigned ? "unassigned" : "project",
        key,
        label: isUnassigned
          ? strings.unassignedGroup
          : item.workspaceName || item.workspacePath,
        workspacePath: isUnassigned ? "" : item.workspacePath,
        isCurrentWorkspace: !isUnassigned && activeWorkspaceKeys.has(key),
        projectPinned: !isUnassigned && projMeta.pinned,
        projectHidden: !isUnassigned && projMeta.hidden,
        collapsed: projMeta.collapsed,
        latestModifiedMs: item.modifiedMs || 0,
        totalSizeBytes: 0,
        items: [],
      });
    }
    const group = byFolder.get(key);
    group.items.push(item);
    group.totalSizeBytes += item.sizeBytes || 0;
    if ((item.modifiedMs || 0) > group.latestModifiedMs) {
      group.latestModifiedMs = item.modifiedMs || 0;
    }
  }

  const projectGroups = Array.from(byFolder.values());
  for (const group of projectGroups) {
    group.items.sort((a, b) => compareConversations(a, b, sortBy));
  }

  projectGroups.sort((a, b) => {
    if (a.isCurrentWorkspace !== b.isCurrentWorkspace) {
      return a.isCurrentWorkspace ? -1 : 1;
    }
    if (a.projectPinned !== b.projectPinned) {
      return a.projectPinned ? -1 : 1;
    }
    const aUnassigned = a.kind === "unassigned";
    const bUnassigned = b.kind === "unassigned";
    if (aUnassigned !== bUnassigned) {
      return aUnassigned ? 1 : -1;
    }
    if (sortBy === "size" && b.totalSizeBytes !== a.totalSizeBytes) {
      return b.totalSizeBytes - a.totalSizeBytes;
    }
    if (b.latestModifiedMs !== a.latestModifiedMs) {
      return b.latestModifiedMs - a.latestModifiedMs;
    }
    return a.label.localeCompare(b.label);
  });

  groups.push(...projectGroups);
  return groups;
}

function createConversationTreeProvider(vscode, deps) {
  const {
    listConversations,
    readConversationExtras,
    loadMeta,
    getConfiguredAgyPath,
    strings = EN,
  } = deps;

  function getActiveWorkspaceKeys() {
    const keys = new Set();
    const folders = vscode.workspace.workspaceFolders || [];
    for (const folder of folders) {
      if (folder && folder.uri && folder.uri.fsPath) {
        const normalized = normalizeWorkspacePath(folder.uri.fsPath);
        const key = getWorkspaceKey(normalized);
        if (key) {
          keys.add(key);
        }
      }
    }
    return keys;
  }

  class GroupTreeItem extends vscode.TreeItem {
    constructor(group, shouldExpand) {
      super(
        group.label,
        shouldExpand
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed
      );
      this.nodeKind = "group";
      this.group = group;
      this.id = `group:${group.key}`;

      if (group.kind === "favorites") {
        this.description = `${group.items.length}`;
        this.contextValue = "agyGroup_favorites";
        this.iconPath = new vscode.ThemeIcon(
          "star-full",
          new vscode.ThemeColor("charts.orange")
        );
        this.tooltip = strings.favoritesTooltip(group.items.length);
      } else if (group.kind === "project") {
        const descParts = [`${group.items.length}`];
        if (group.isCurrentWorkspace) {
          descParts.push(strings.currentProject);
        }
        if (group.projectPinned) {
          descParts.push(strings.pinnedTag);
        }
        if (group.projectHidden) {
          descParts.push(strings.hiddenTag);
        }
        this.description = descParts.join(" · ");

        const pinToken = group.projectPinned ? "pinned" : "unpinned";
        const hiddenToken = group.projectHidden ? "hidden" : "visible";
        this.contextValue = `agyGroup_project_${pinToken}_${hiddenToken}`;

        if (group.projectHidden) {
          this.iconPath = new vscode.ThemeIcon(
            "eye-closed",
            new vscode.ThemeColor("disabledForeground")
          );
        } else if (group.isCurrentWorkspace) {
          this.iconPath = new vscode.ThemeIcon(
            "folder-active",
            new vscode.ThemeColor("charts.blue")
          );
        } else if (group.projectPinned) {
          this.iconPath = new vscode.ThemeIcon(
            "pinned",
            new vscode.ThemeColor("charts.yellow")
          );
        } else {
          this.iconPath = new vscode.ThemeIcon("folder");
        }

        const md = new vscode.MarkdownString();
        md.isTrusted = false;
        md.appendMarkdown(
          `${strings.projectTooltipHeader(group.label, group.items.length)}\n\n`
        );
        md.appendMarkdown(`${strings.pathLabel}: \`${group.workspacePath}\``);
        if (group.isCurrentWorkspace) {
          md.appendMarkdown(`\n\n${strings.currentWorkspaceNote}`);
        }
        this.tooltip = md;
      } else {
        this.description = `${group.items.length}`;
        this.contextValue = "agyGroup_unassigned";
        this.iconPath = new vscode.ThemeIcon("inbox");
        this.tooltip = strings.unassignedTooltip(group.items.length);
      }
    }
  }

  class ConversationTreeItem extends vscode.TreeItem {
    constructor(conversation, scopePrefix, showProjectInDesc, terminalFlags, parentGroup) {
      super(conversation.displayTitle, vscode.TreeItemCollapsibleState.None);
      this.nodeKind = "conversation";
      this.conversation = conversation;
      this.parentGroup = parentGroup || null;
      this.id = `${scopePrefix}:${conversation.id}`;

      const isActive = Boolean(terminalFlags && terminalFlags.isActive);
      const isOpen = Boolean(terminalFlags && terminalFlags.isOpen);

      const descParts = [];
      if (isActive) {
        descParts.push(strings.activeSessionTag);
      } else if (isOpen) {
        descParts.push(strings.openSessionTag);
      }
      if (showProjectInDesc && conversation.workspaceName) {
        descParts.push(conversation.workspaceName);
      }
      const shortTime = formatShortTime(conversation.modified);
      if (shortTime) {
        descParts.push(shortTime);
      }
      if (conversation.size) {
        descParts.push(conversation.size);
      }
      if (conversation.status) {
        descParts.push(conversation.status);
      }
      if (conversation.hidden) {
        descParts.push(strings.hiddenTag);
      }
      if (conversation.isSubagent) {
        descParts.push(strings.subagentTag);
      } else if (conversation.stepCount === 0 && conversation.title === "(untitled)") {
        descParts.push(strings.emptyTag);
      }
      this.description = descParts.join(" · ");

      const pinToken = conversation.pinned ? "pinned" : "unpinned";
      const starToken = conversation.starred ? "starred" : "unstarred";
      const hiddenToken = conversation.hidden ? "hidden" : "visible";
      const openToken = isOpen ? "open" : "closed";
      this.contextValue = `agyConv_${pinToken}_${starToken}_${hiddenToken}_${openToken}`;

      if (isActive) {
        this.iconPath = new vscode.ThemeIcon(
          "terminal",
          new vscode.ThemeColor("charts.blue")
        );
      } else if (isOpen) {
        this.iconPath = new vscode.ThemeIcon(
          "terminal",
          new vscode.ThemeColor("charts.green")
        );
      } else if (conversation.pinned) {
        this.iconPath = new vscode.ThemeIcon(
          "pinned",
          new vscode.ThemeColor("charts.yellow")
        );
      } else if (conversation.starred) {
        this.iconPath = new vscode.ThemeIcon(
          "star-full",
          new vscode.ThemeColor("charts.orange")
        );
      } else if (conversation.hidden) {
        this.iconPath = new vscode.ThemeIcon(
          "eye-closed",
          new vscode.ThemeColor("disabledForeground")
        );
      } else if (String(conversation.status).toLowerCase() === "active") {
        this.iconPath = new vscode.ThemeIcon(
          "comment-discussion",
          new vscode.ThemeColor("charts.green")
        );
      } else {
        this.iconPath = new vscode.ThemeIcon("comment-discussion");
      }

      const md = new vscode.MarkdownString();
      md.isTrusted = false;
      md.appendMarkdown(`**${conversation.displayTitle}**\n\n`);
      if (conversation.alias && conversation.alias !== conversation.title) {
        md.appendMarkdown(`${strings.originalTitleLabel}: ${conversation.title}\n\n`);
      }
      if (conversation.workspacePath) {
        md.appendMarkdown(`${strings.projectLabel}: \`${conversation.workspacePath}\`\n\n`);
      }
      if (conversation.preview) {
        md.appendMarkdown(
          `${strings.summaryLabel}: ${truncateText(conversation.preview, 180)}\n\n`
        );
      }
      const stats = [
        `${strings.timeLabel}: ${conversation.modified}`,
        `${strings.sizeLabel}: ${conversation.size}`,
        `${strings.statusLabel}: ${conversation.status}`,
      ];
      if (typeof conversation.stepCount === "number") {
        stats.push(`${strings.stepsLabel}: ${conversation.stepCount}`);
      }
      md.appendMarkdown(`${stats.join(" | ")}\n\n`);
      md.appendMarkdown(`ID: \`${conversation.id}\``);

      const flags = [];
      if (isActive) {
        flags.push(strings.flagActive);
      } else if (isOpen) {
        flags.push(strings.flagOpen);
      }
      if (conversation.pinned) {
        flags.push(strings.flagPinned);
      }
      if (conversation.starred) {
        flags.push(strings.flagStarred);
      }
      if (conversation.hidden) {
        flags.push(strings.flagHidden);
      }
      if (conversation.isSubagent) {
        flags.push(strings.flagSubagent);
      }
      if (flags.length > 0) {
        md.appendMarkdown(`\n\n${strings.flagsLabel}: ${flags.join(" / ")}`);
      }
      this.tooltip = md;

      this.command = {
        command: "agyTitle.openConversation",
        title: "Open Conversation",
        arguments: [conversation],
      };
    }
  }

  class ConversationTreeDataProvider {
    constructor() {
      this._onDidChangeTreeData = new vscode.EventEmitter();
      this.onDidChangeTreeData = this._onDidChangeTreeData.event;

      this._conversations = [];
      this._extras = new Map();
      this._extrasSource = "";
      this._meta = loadMeta();
      this._searchQuery = "";
      this._showHidden = false;
      this._showNoise = false;
      this._groupByProject = true;
      this._currentProjectOnly = false;
      this._sortBy = "time";
      this._activeConversationId = "";
      this._openConversationIds = new Set();
      this._lastError = null;
      this._lastSnapshotKey = "";
      this._inFlight = false;
      this._pendingReload = false;
      this._treeView = null;
    }

    attachTreeView(treeView) {
      this._treeView = treeView;
      this._updateViewChrome();
    }

    getSearchQuery() {
      return this._searchQuery;
    }

    setSearchQuery(query) {
      this._searchQuery = typeof query === "string" ? query.trim() : "";
      this._updateViewChrome();
      this._onDidChangeTreeData.fire(undefined);
    }

    isShowingHidden() {
      return this._showHidden;
    }

    toggleShowHidden() {
      this._showHidden = !this._showHidden;
      this._updateViewChrome();
      this._onDidChangeTreeData.fire(undefined);
      return this._showHidden;
    }

    isShowingNoise() {
      return this._showNoise;
    }

    toggleShowNoise() {
      this._showNoise = !this._showNoise;
      this._updateViewChrome();
      this._onDidChangeTreeData.fire(undefined);
      return this._showNoise;
    }

    isGroupedByProject() {
      return this._groupByProject;
    }

    toggleGroupByProject() {
      this._groupByProject = !this._groupByProject;
      this._updateViewChrome();
      this._onDidChangeTreeData.fire(undefined);
      return this._groupByProject;
    }

    isCurrentProjectOnly() {
      return this._currentProjectOnly;
    }

    toggleCurrentProjectOnly() {
      this._currentProjectOnly = !this._currentProjectOnly;
      this._updateViewChrome();
      this._onDidChangeTreeData.fire(undefined);
      return this._currentProjectOnly;
    }

    getSortBy() {
      return this._sortBy;
    }

    toggleSortBy() {
      this._sortBy = this._sortBy === "time" ? "size" : "time";
      this._updateViewChrome();
      this._onDidChangeTreeData.fire(undefined);
      return this._sortBy;
    }

    setTerminalState(state) {
      const nextActive =
        state && typeof state.activeConversationId === "string"
          ? state.activeConversationId
          : "";
      const nextOpen =
        state && state.openConversationIds instanceof Set
          ? state.openConversationIds
          : new Set();

      const prevOpenKey = Array.from(this._openConversationIds).sort().join(",");
      const nextOpenKey = Array.from(nextOpen).sort().join(",");
      if (nextActive === this._activeConversationId && prevOpenKey === nextOpenKey) {
        return;
      }

      this._activeConversationId = nextActive;
      this._openConversationIds = nextOpen;
      const visible = this._getVisible();
      this._lastSnapshotKey = this._computeSnapshotKey(visible);
      this._updateViewChrome(visible);
      this._onDidChangeTreeData.fire(undefined);
    }

    getActiveConversationId() {
      return this._activeConversationId;
    }

    getVisibleConversations() {
      return this._getVisible();
    }

    findTreeItemForConversation(conversationId) {
      const cleanId = String(conversationId || "").trim().toLowerCase();
      if (!cleanId) {
        return null;
      }
      const visible = this._getVisible();
      const target = visible.find((c) => c.id === cleanId);
      if (!target) {
        return null;
      }
      const flags = {
        isActive: cleanId === this._activeConversationId,
        isOpen: this._openConversationIds.has(cleanId),
      };
      if (!this._groupByProject) {
        return new ConversationTreeItem(target, "flat", true, flags, null);
      }
      const groups = buildGroupedTree(visible, {
        activeWorkspaceKeys: getActiveWorkspaceKeys(),
        meta: this._meta,
        sortBy: this._sortBy,
        strings,
      });
      const projectGroup =
        groups.find((g) => g.kind !== "favorites" && g.items.some((i) => i.id === cleanId)) ||
        groups.find((g) => g.items.some((i) => i.id === cleanId));
      if (!projectGroup) {
        return null;
      }
      const parentItem = new GroupTreeItem(projectGroup, true);
      const isFav = projectGroup.kind === "favorites";
      const scopePrefix = isFav ? "fav" : `proj:${projectGroup.key}`;
      return new ConversationTreeItem(target, scopePrefix, isFav, flags, parentItem);
    }

    reloadMetaOnly() {
      this._meta = loadMeta();
      const visible = this._getVisible();
      this._lastSnapshotKey = this._computeSnapshotKey(visible);
      this._updateViewChrome(visible);
      this._onDidChangeTreeData.fire(undefined);
    }

    _computeSnapshotKey(visible) {
      const openSorted = Array.from(this._openConversationIds).sort().join(",");
      const itemsPart = visible
        .map(
          (c) =>
            `${c.id}|${c.displayTitle}|${c.modified}|${c.size}|${c.status}|${c.pinned ? 1 : 0}${c.starred ? 1 : 0}${c.hidden ? 1 : 0}|${c.workspaceKey}`
        )
        .join("\n");
      return [
        this._lastError || "",
        this._groupByProject ? "G" : "F",
        this._currentProjectOnly ? "C" : "",
        this._sortBy,
        this._showHidden ? "H" : "",
        this._showNoise ? "N" : "",
        this._searchQuery,
        this._activeConversationId,
        openSorted,
        itemsPart,
      ].join("::");
    }

    async refresh(options = {}) {
      const forceRender = Boolean(options.force);
      if (this._inFlight) {
        this._pendingReload = true;
        return;
      }
      this._inFlight = true;
      try {
        this._meta = loadMeta();
        const [cliResult, extrasResult] = await Promise.all([
          listConversations({ agyPath: getConfiguredAgyPath() }),
          Promise.resolve().then(() =>
            readConversationExtras({
              previousExtras: this._extras,
              previousSource: this._extrasSource,
            })
          ),
        ]);
        this._conversations = cliResult.conversations;
        if (extrasResult && extrasResult.extras instanceof Map) {
          this._extras = extrasResult.extras;
          this._extrasSource = extrasResult.source || this._extrasSource;
        }
        this._lastError = null;
      } catch (err) {
        this._lastError = err && err.message ? err.message : String(err);
      } finally {
        this._inFlight = false;
        const visible = this._getVisible();
        const nextKey = this._computeSnapshotKey(visible);
        const changed = forceRender || nextKey !== this._lastSnapshotKey;
        this._lastSnapshotKey = nextKey;
        this._updateViewChrome(visible);
        if (changed) {
          this._onDidChangeTreeData.fire(undefined);
        }
        if (this._pendingReload) {
          this._pendingReload = false;
          this.refresh();
        }
      }
    }

    _getVisible() {
      return buildVisibleConversations(
        this._conversations,
        this._meta,
        this._extras,
        {
          searchQuery: this._searchQuery,
          showHidden: this._showHidden,
          showNoise: this._showNoise,
          sortBy: this._sortBy,
          currentProjectOnly: this._currentProjectOnly,
          activeWorkspaceKeys: getActiveWorkspaceKeys(),
        }
      );
    }

    _updateViewChrome(precomputedVisible) {
      if (!this._treeView) {
        return;
      }
      const visible = precomputedVisible || this._getVisible();

      const descParts = [];
      if (this._searchQuery) {
        descParts.push(`${strings.filterPrefix}: "${this._searchQuery}"`);
      }
      if (this._currentProjectOnly) {
        descParts.push(strings.currentOnlyTag);
      }
      if (!this._groupByProject) {
        descParts.push(strings.flatTag);
      }
      if (this._sortBy === "size") {
        descParts.push(strings.sortSizeTag);
      }
      if (this._showHidden) {
        descParts.push(strings.withHiddenTag);
      }
      if (this._showNoise) {
        descParts.push(strings.withNoiseTag);
      }
      descParts.push(`${visible.length}/${this._conversations.length}`);
      this._treeView.description = descParts.join(" · ");

      if (this._lastError) {
        this._treeView.message = strings.errLoadFailed(this._lastError);
      } else if (visible.length === 0) {
        if (this._searchQuery) {
          this._treeView.message = strings.msgNoMatch(this._searchQuery);
        } else if (this._currentProjectOnly && this._conversations.length > 0) {
          this._treeView.message = strings.msgNoCurrentProject;
        } else if (this._conversations.length > 0) {
          this._treeView.message = strings.msgAllFiltered;
        } else {
          this._treeView.message = strings.msgEmpty;
        }
      } else {
        this._treeView.message = undefined;
      }
    }

    getTreeItem(element) {
      return element;
    }

    getParent(element) {
      if (element && element.nodeKind === "conversation") {
        return element.parentGroup || undefined;
      }
      return undefined;
    }

    getChildren(element) {
      if (element && element.nodeKind === "group") {
        const group = element.group;
        const isFav = group.kind === "favorites";
        const scopePrefix = isFav ? "fav" : `proj:${group.key}`;
        return group.items.map((conv) => {
          const flags = {
            isActive: conv.id === this._activeConversationId,
            isOpen: this._openConversationIds.has(conv.id),
          };
          return new ConversationTreeItem(conv, scopePrefix, isFav, flags, element);
        });
      }
      if (element) {
        return [];
      }

      const visible = this._getVisible();
      if (!this._groupByProject) {
        return visible.map((conv) => {
          const flags = {
            isActive: conv.id === this._activeConversationId,
            isOpen: this._openConversationIds.has(conv.id),
          };
          return new ConversationTreeItem(conv, "flat", true, flags, null);
        });
      }

      const groups = buildGroupedTree(visible, {
        activeWorkspaceKeys: getActiveWorkspaceKeys(),
        meta: this._meta,
        sortBy: this._sortBy,
        strings,
      });

      let expandedProjects = 0;
      return groups.map((group) => {
        let shouldExpand = false;
        if (this._searchQuery) {
          shouldExpand = true;
        } else if (typeof group.collapsed === "boolean") {
          shouldExpand = !group.collapsed;
        } else if (group.kind === "favorites" || group.isCurrentWorkspace) {
          shouldExpand = true;
        } else if (group.kind === "project" && expandedProjects < 2) {
          shouldExpand = true;
          expandedProjects += 1;
        }
        return new GroupTreeItem(group, shouldExpand);
      });
    }

    dispose() {
      this._onDidChangeTreeData.dispose();
    }
  }

  return new ConversationTreeDataProvider();
}

module.exports = {
  FAVORITES_KEY,
  UNASSIGNED_KEY,
  formatShortTime,
  truncateText,
  isNoiseConversation,
  enrichConversations,
  compareConversations,
  buildVisibleConversations,
  buildGroupedTree,
  createConversationTreeProvider,
};
