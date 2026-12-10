"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");

const {
  parseConversationsOutput,
  parseSizeBytes,
  deleteConversation,
} = require("../lib/agyCli");
const {
  normalizeWorkspacePath,
  parseFirstWorkspaceUri,
  getWorkspaceName,
  getWorkspaceKey,
  readConversationExtras,
} = require("../lib/localMetaReader");
const {
  loadMeta,
  saveMeta,
  updateConversationMeta,
  removeConversationMeta,
  getConversationMeta,
  updateProjectMeta,
  getProjectMeta,
} = require("../lib/metaStore");
const {
  buildVisibleConversations,
  buildGroupedTree,
  formatShortTime,
  FAVORITES_KEY,
  UNASSIGNED_KEY,
} = require("../lib/conversationTree");

describe("parseConversationsOutput", () => {
  it("parses Chinese, English, mixed titles, untitled rows and sorts newest first", () => {
    const sample = [
      "Saved conversations: 5 (total 22.1 MB)",
      "",
      "ID                                    SIZE      MODIFIED          STATUS  TITLE",
      "00000001-0000-4000-8000-000000000001  384.0 KB  2026-11-17 03:25  idle    (untitled)",
      "00000002-0000-4000-8000-000000000002  1.5 MB    2026-11-24 03:39  idle    中文标题与进度查询",
      "00000003-0000-4000-8000-000000000003  4.6 MB    2026-11-25 04:40  idle    demo-web 路由重构",
      "00000004-0000-4000-8000-000000000004  2.5 MB    2026-12-08 03:52  active  任务 2.本地部署与同步脚本",
      "00000005-0000-4000-8000-000000000005  7.9 MB    2026-12-08 03:52  active  Fix SQLite WAL lock",
      "",
      "Showing 5 of 5 conversations.",
    ].join("\r\n");

    const rows = parseConversationsOutput(sample);
    assert.equal(rows.length, 5);
    assert.equal(rows[0].id, "00000005-0000-4000-8000-000000000005");
    assert.equal(rows[1].title, "任务 2.本地部署与同步脚本");
    assert.equal(rows[2].title, "demo-web 路由重构");
    assert.equal(rows[3].title, "中文标题与进度查询");
    assert.equal(rows[4].title, "(untitled)");
  });

  it("handles ANSI escape codes and empty output safely", () => {
    assert.deepEqual(parseConversationsOutput(""), []);
    const ansiLine =
      "\x1b[32m00000002-0000-4000-8000-000000000002\x1b[0m  1.5 MB  2026-12-01 10:00  active  中文标题测试_1";
    const rows = parseConversationsOutput(ansiLine);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].title, "中文标题测试_1");
  });
});

describe("localMetaReader workspace URI decoding", () => {
  it("decodes file:/// URIs with spaces and Chinese characters on current platform", () => {
    if (process.platform === "win32") {
      const withSpaces = parseFirstWorkspaceUri('["file:///D:/projects/demo%20app"]');
      assert.equal(withSpaces, path.normalize("D:\\projects\\demo app"));
      assert.equal(getWorkspaceName(withSpaces), "demo app");

      const withChinese = normalizeWorkspacePath(
        "file:///D:/%E9%A1%B9%E7%9B%AE%E7%9B%AE%E5%BD%95/"
      );
      assert.equal(withChinese, path.normalize("D:\\项目目录"));
      assert.equal(getWorkspaceName(withChinese), "项目目录");
    } else {
      const withSpaces = parseFirstWorkspaceUri('["file:///Users/demo/demo%20app"]');
      assert.equal(withSpaces, "/Users/demo/demo app");
      assert.equal(getWorkspaceName(withSpaces), "demo app");

      const withChinese = normalizeWorkspacePath(
        "file:///Users/demo/%E9%A1%B9%E7%9B%AE%E7%9B%AE%E5%BD%95/"
      );
      assert.equal(withChinese, "/Users/demo/项目目录");
      assert.equal(getWorkspaceName(withChinese), "项目目录");
    }

    assert.equal(parseFirstWorkspaceUri(""), "");
    assert.equal(parseFirstWorkspaceUri("[]"), "");
  });
});

describe("metaStore local JSON persistence", () => {
  it("persists separate pinned, starred, hidden flags and UTF-8 Chinese aliases", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-meta-test-"));
    const metaFile = path.join(tmpDir, "agy-sidebar-meta.json");

    try {
      assert.deepEqual(loadMeta(metaFile), {
        version: 1,
        conversations: {},
        projects: {},
      });

      const id = "00000002-0000-4000-8000-000000000002";
      updateConversationMeta(
        id,
        { alias: "核心部署会话", pinned: true, starred: true },
        metaFile
      );

      const entry = getConversationMeta(loadMeta(metaFile), id);
      assert.equal(entry.alias, "核心部署会话");
      assert.equal(entry.pinned, true);
      assert.equal(entry.starred, true);
      assert.equal(entry.hidden, false);

      // Unpinning keeps starred intact
      updateConversationMeta(id, { pinned: false }, metaFile);
      const afterUnpin = getConversationMeta(loadMeta(metaFile), id);
      assert.equal(afterUnpin.pinned, false);
      assert.equal(afterUnpin.starred, true);

      // Clearing all flags removes entry cleanly
      updateConversationMeta(id, { alias: " ", starred: false }, metaFile);
      assert.equal(loadMeta(metaFile).conversations[id], undefined);

      // Corrupted JSON recovers cleanly
      fs.writeFileSync(metaFile, "{ broken json", "utf8");
      assert.deepEqual(loadMeta(metaFile), {
        version: 1,
        conversations: {},
        projects: {},
      });

      // Direct saveMeta round-trip
      saveMeta(
        {
          version: 1,
          conversations: {
            [id]: { alias: "收藏测试", starred: true },
          },
        },
        metaFile
      );
      assert.equal(getConversationMeta(loadMeta(metaFile), id).starred, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("grouped tree, separate pin/star, and noise filter", () => {
  const mkConv = (id, title, modified, status = "idle") => ({
    id,
    title,
    modified,
    modifiedMs: Date.parse(modified.replace(" ", "T")),
    size: "2.0 MB",
    status,
  });

  const conversations = [
    mkConv("11110000-0000-4000-8000-000000000001", "项目A最新对话", "2026-12-08 03:50", "active"),
    mkConv("11110000-0000-4000-8000-000000000002", "项目A置顶旧对话", "2026-11-20 01:00"),
    mkConv("22220000-0000-4000-8000-000000000003", "项目B收藏对话", "2026-12-07 12:00"),
    mkConv("33330000-0000-4000-8000-000000000004", "(untitled)", "2026-12-08 03:55"),
    mkConv("44440000-0000-4000-8000-000000000005", "(untitled)", "2026-12-08 03:54"),
    mkConv("55550000-0000-4000-8000-000000000006", "无目录对话", "2026-12-01 09:00"),
  ];

  const extras = new Map([
    [
      "11110000-0000-4000-8000-000000000001",
      {
        workspacePath: "D:\\projects\\demo-web",
        workspaceName: "demo-web",
        workspaceKey: getWorkspaceKey("D:\\projects\\demo-web"),
        stepCount: 25,
        isSubagent: false,
      },
    ],
    [
      "11110000-0000-4000-8000-000000000002",
      {
        workspacePath: "D:\\projects\\demo-web",
        workspaceName: "demo-web",
        workspaceKey: getWorkspaceKey("D:\\projects\\demo-web"),
        stepCount: 12,
        isSubagent: false,
      },
    ],
    [
      "22220000-0000-4000-8000-000000000003",
      {
        workspacePath: "D:\\projects\\ml-pipeline",
        workspaceName: "ml-pipeline",
        workspaceKey: getWorkspaceKey("D:\\projects\\ml-pipeline"),
        stepCount: 40,
        isSubagent: false,
      },
    ],
    [
      "33330000-0000-4000-8000-000000000004",
      {
        workspacePath: "D:\\projects\\ml-pipeline",
        workspaceName: "ml-pipeline",
        workspaceKey: getWorkspaceKey("D:\\projects\\ml-pipeline"),
        stepCount: 6,
        isSubagent: true,
      },
    ],
    [
      "44440000-0000-4000-8000-000000000005",
      {
        workspacePath: "D:\\projects\\ml-pipeline",
        workspaceName: "ml-pipeline",
        workspaceKey: getWorkspaceKey("D:\\projects\\ml-pipeline"),
        stepCount: 0,
        isSubagent: false,
      },
    ],
  ]);

  const meta = {
    version: 1,
    conversations: {
      "11110000-0000-4000-8000-000000000002": { pinned: true },
      "22220000-0000-4000-8000-000000000003": { starred: true, alias: "星标收藏项" },
    },
  };

  it("hides subagents and empty sessions by default, and reveals them when showNoise is true", () => {
    const clean = buildVisibleConversations(conversations, meta, extras);
    assert.equal(clean.length, 4);
    assert.ok(!clean.some((c) => c.id === "33330000-0000-4000-8000-000000000004"));
    assert.ok(!clean.some((c) => c.id === "44440000-0000-4000-8000-000000000005"));

    const withNoise = buildVisibleConversations(conversations, meta, extras, {
      showNoise: true,
    });
    assert.equal(withNoise.length, 6);
  });

  it("builds Favorites group, keeps copy in project folder, sorts pinned first inside folder, and prioritizes current workspace", () => {
    const visible = buildVisibleConversations(conversations, meta, extras);
    const groups = buildGroupedTree(visible, {
      activeWorkspaceKeys: new Set([getWorkspaceKey("D:\\projects\\ml-pipeline")]),
    });

    assert.deepEqual(
      groups.map((g) => g.key),
      [
        FAVORITES_KEY,
        getWorkspaceKey("D:\\projects\\ml-pipeline"),
        getWorkspaceKey("D:\\projects\\demo-web"),
        UNASSIGNED_KEY,
      ]
    );

    // Favorites contains starred item
    assert.equal(groups[0].items.length, 1);
    assert.equal(groups[0].items[0].id, "22220000-0000-4000-8000-000000000003");

    // Project folder still keeps a copy of the starred item
    assert.equal(groups[1].isCurrentWorkspace, true);
    assert.equal(groups[1].items.length, 1);
    assert.equal(groups[1].items[0].id, "22220000-0000-4000-8000-000000000003");

    // Inside demo-web, pinned older conversation comes before newer unpinned one
    assert.equal(groups[2].items[0].id, "11110000-0000-4000-8000-000000000002");
    assert.equal(groups[2].items[1].id, "11110000-0000-4000-8000-000000000001");
  });

  it("searches by project folder name as well as alias/title/id", () => {
    const visible = buildVisibleConversations(conversations, meta, extras, {
      searchQuery: "demo-web",
    });
    assert.equal(visible.length, 2);
    assert.equal(formatShortTime("2026-12-08 03:50", 2026), "12-08 03:50");
  });
});

describe("flicker protection and cache retention", () => {
  it("retains last good sqlite extras instead of downgrading to history.jsonl on transient DB failure", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cache-test-"));
    const historyFile = path.join(tmpDir, "history.jsonl");
    const missingDb = path.join(tmpDir, "missing.db");

    try {
      const id = "99990000-0000-4000-8000-000000000009";
      const demoWorkspace = path.join(tmpDir, "demo-web");
      fs.writeFileSync(
        historyFile,
        JSON.stringify({
          display: "/resume",
          workspace: demoWorkspace,
          conversationId: id,
        }) + "\n",
        "utf8"
      );

      const previousExtras = new Map([
        [
          id,
          {
            workspacePath: demoWorkspace,
            workspaceName: "demo-web",
            workspaceKey: getWorkspaceKey(demoWorkspace),
            preview: "",
            stepCount: 0,
            isSubagent: false,
          },
        ],
      ]);

      const retained = readConversationExtras({
        dbPath: missingDb,
        historyPath: historyFile,
        previousExtras,
        previousSource: "sqlite",
      });
      assert.equal(retained.source, "sqlite");
      assert.equal(retained.stale, true);
      assert.equal(retained.extras.get(id).stepCount, 0);

      const fallback = readConversationExtras({
        dbPath: missingDb,
        historyPath: historyFile,
      });
      assert.equal(fallback.source, "history");
      assert.equal(fallback.stale, false);
      assert.equal(fallback.extras.get(id).workspaceName, "demo-web");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("proxy env inheritance (proxy machine vs transparent gateway machine)", () => {
  it("inherits proxy vars when Profile defines them and passes empty env on gateway machines without Profile", () => {
    const Module = require("node:module");
    const origLoad = Module._load;
    let mockProfiles = null;
    const createdTerminals = [];

    const mockVscode = {
      TerminalLocation: { Editor: 2 },
      workspace: {
        workspaceFolders: [],
        getConfiguration: () => ({
          inspect: () => ({ globalValue: mockProfiles }),
        }),
      },
      window: {
        terminals: [],
        onDidCloseTerminal: () => ({ dispose() {} }),
        createTerminal: (opts) => {
          const term = {
            creationOptions: opts,
            exitStatus: undefined,
            show() {},
          };
          createdTerminals.push(term);
          mockVscode.window.terminals.push(term);
          return term;
        },
      },
      commands: { executeCommand: async () => {} },
    };

    const tmPath = require.resolve("../lib/terminalManager");
    delete require.cache[tmPath];
    Module._load = function (request, parent, isMain) {
      if (request === "vscode") {
        return mockVscode;
      }
      return origLoad.apply(this, arguments);
    };

    const origNoColor = process.env.NO_COLOR;
    const origTerm = process.env.TERM;
    delete process.env.NO_COLOR;
    delete process.env.TERM;

    try {
      const {
        ConversationTerminalManager,
        getProfileSettingKey,
      } = require("../lib/terminalManager");
      assert.equal(getProfileSettingKey("win32"), "profiles.windows");
      assert.equal(getProfileSettingKey("darwin"), "profiles.osx");
      assert.equal(getProfileSettingKey("linux"), "profiles.linux");
      const mgr = new ConversationTerminalManager();

      mockProfiles = {};
      mgr.openNewConversation("agy.exe");
      assert.deepEqual(createdTerminals[0].creationOptions.env, {});

      // Dirty headless env (NO_COLOR / TERM=dumb) is defensively stripped
      process.env.NO_COLOR = "1";
      process.env.TERM = "dumb";
      mgr.openNewConversation("agy.exe");
      assert.deepEqual(createdTerminals[1].creationOptions.env, {
        NO_COLOR: null,
        TERM: null,
      });
      delete process.env.NO_COLOR;
      delete process.env.TERM;

      mockProfiles = {
        "Antigravity (agy)": {
          env: {
            HTTP_PROXY: "http://127.0.0.1:7890",
            HTTPS_PROXY: "http://127.0.0.1:7890",
            NO_PROXY: "localhost,127.0.0.1",
            UNRELATED_VAR: "ignored",
          },
        },
      };
      mgr.openOrFocusConversation(
        { id: "11110000-0000-4000-8000-000000000001", title: "测试" },
        "agy.exe"
      );
      assert.deepEqual(createdTerminals[2].creationOptions.env, {
        HTTP_PROXY: "http://127.0.0.1:7890",
        HTTPS_PROXY: "http://127.0.0.1:7890",
        NO_PROXY: "localhost,127.0.0.1",
      });

      mgr.dispose();
    } finally {
      if (origNoColor === undefined) delete process.env.NO_COLOR;
      else process.env.NO_COLOR = origNoColor;
      if (origTerm === undefined) delete process.env.TERM;
      else process.env.TERM = origTerm;
      Module._load = origLoad;
      delete require.cache[tmPath];
    }
  });
});

describe("v1.1.0 project controls, size sorting, and active terminal state", () => {
  it("parses size strings into bytes and sorts by size when requested", () => {
    assert.equal(parseSizeBytes("512 B"), 512);
    assert.equal(parseSizeBytes("2.0 KB"), 2048);
    assert.equal(parseSizeBytes("1.5 MB"), Math.round(1.5 * 1024 * 1024));
    assert.equal(parseSizeBytes("1.0 GB"), 1024 * 1024 * 1024);

    const rows = parseConversationsOutput(
      [
        "00000001-0000-4000-8000-000000000001  500.0 KB  2026-12-09 01:00  idle  small-new",
        "00000002-0000-4000-8000-000000000002  25.0 MB   2026-11-01 01:00  idle  big-old",
      ].join("\n")
    );
    const bySize = buildVisibleConversations(
      rows,
      { version: 1, conversations: {}, projects: {} },
      new Map(),
      { sortBy: "size" }
    );
    assert.equal(bySize[0].title, "big-old");
    assert.equal(bySize[1].title, "small-new");
  });

  it("persists project pin, hide, and collapsed state and filters hidden projects", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-proj-meta-"));
    const metaFile = path.join(tmpDir, "agy-sidebar-meta.json");
    try {
      const keyA = getWorkspaceKey("D:\\projects\\demo-web");
      const keyB = getWorkspaceKey("D:\\projects\\ml-pipeline");
      updateProjectMeta(keyA, { pinned: true, collapsed: true }, metaFile);
      updateProjectMeta(keyB, { hidden: true }, metaFile);

      const meta = loadMeta(metaFile);
      assert.deepEqual(getProjectMeta(meta, keyA), {
        pinned: true,
        hidden: false,
        collapsed: true,
      });
      assert.deepEqual(getProjectMeta(meta, keyB), {
        pinned: false,
        hidden: true,
        collapsed: null,
      });

      const convs = [
        {
          id: "11110000-0000-4000-8000-000000000001",
          title: "Web task",
          modified: "2026-12-08 01:00",
          modifiedMs: Date.parse("2026-12-08T01:00"),
          size: "1.0 MB",
          sizeBytes: 1024 * 1024,
          status: "idle",
        },
        {
          id: "22220000-0000-4000-8000-000000000002",
          title: "ML task",
          modified: "2026-12-09 01:00",
          modifiedMs: Date.parse("2026-12-09T01:00"),
          size: "2.0 MB",
          sizeBytes: 2 * 1024 * 1024,
          status: "idle",
        },
      ];
      const extras = new Map([
        [
          "11110000-0000-4000-8000-000000000001",
          {
            workspacePath: "D:\\projects\\demo-web",
            workspaceName: "demo-web",
            workspaceKey: keyA,
            stepCount: 5,
            isSubagent: false,
          },
        ],
        [
          "22220000-0000-4000-8000-000000000002",
          {
            workspacePath: "D:\\projects\\ml-pipeline",
            workspaceName: "ml-pipeline",
            workspaceKey: keyB,
            stepCount: 5,
            isSubagent: false,
          },
        ],
      ]);

      // Hidden project B is filtered out by default
      const visible = buildVisibleConversations(convs, meta, extras);
      assert.equal(visible.length, 1);
      assert.equal(visible[0].workspaceName, "demo-web");

      // showHidden reveals project B, and pinned project A sorts above B
      const withHidden = buildVisibleConversations(convs, meta, extras, {
        showHidden: true,
      });
      const groups = buildGroupedTree(withHidden, { meta });
      assert.equal(groups[0].key, keyA);
      assert.equal(groups[0].collapsed, true);
      assert.equal(groups[1].key, keyB);
      assert.equal(groups[1].projectHidden, true);

      // currentProjectOnly keeps only active workspace
      const currentOnly = buildVisibleConversations(convs, meta, extras, {
        showHidden: true,
        currentProjectOnly: true,
        activeWorkspaceKeys: new Set([keyB]),
      });
      assert.equal(currentOnly.length, 1);
      assert.equal(currentOnly[0].workspaceName, "ml-pipeline");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("tracks activeConversationId, openConversationIds, and closes conversation terminals", () => {
    const Module = require("node:module");
    const origLoad = Module._load;
    let disposedCount = 0;

    const term1 = {
      creationOptions: { shellArgs: ["--resume", "11110000-0000-4000-8000-000000000001"] },
      exitStatus: undefined,
      dispose() {
        disposedCount += 1;
        this.exitStatus = { code: 0 };
      },
    };
    const term2 = {
      creationOptions: { shellArgs: ["--resume=22220000-0000-4000-8000-000000000002"] },
      exitStatus: undefined,
      dispose() {
        disposedCount += 1;
        this.exitStatus = { code: 0 };
      },
    };

    const mockVscode = {
      TerminalLocation: { Editor: 2 },
      workspace: {
        workspaceFolders: [],
        getConfiguration: () => ({ inspect: () => ({ globalValue: {} }) }),
      },
      window: {
        terminals: [term1, term2],
        activeTerminal: term2,
        onDidCloseTerminal: () => ({ dispose() {} }),
      },
      commands: { executeCommand: async () => {} },
    };

    const tmPath = require.resolve("../lib/terminalManager");
    delete require.cache[tmPath];
    Module._load = function (request) {
      if (request === "vscode") {
        return mockVscode;
      }
      return origLoad.apply(this, arguments);
    };

    try {
      const {
        ConversationTerminalManager,
        getProfileSettingKey,
      } = require("../lib/terminalManager");
      assert.equal(getProfileSettingKey("win32"), "profiles.windows");
      assert.equal(getProfileSettingKey("darwin"), "profiles.osx");
      assert.equal(getProfileSettingKey("linux"), "profiles.linux");
      const mgr = new ConversationTerminalManager();
      const state = mgr.getTerminalState();
      assert.equal(state.activeConversationId, "22220000-0000-4000-8000-000000000002");
      assert.equal(state.openConversationIds.size, 2);

      assert.equal(
        mgr.closeConversationTerminal("11110000-0000-4000-8000-000000000001"),
        true
      );
      assert.equal(disposedCount, 1);
      mgr.dispose();
    } finally {
      Module._load = origLoad;
      delete require.cache[tmPath];
    }
  });
});

describe("v1.2.1 delete safety and metadata cleanup", () => {
  it("rejects invalid conversation IDs before invoking agy CLI", async () => {
    await assert.rejects(
      () => deleteConversation("--older-than=1d"),
      /Invalid conversation ID/
    );
    await assert.rejects(() => deleteConversation(""), /Invalid conversation ID/);
  });

  it("removes deleted conversation metadata cleanly without affecting other entries", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-del-meta-"));
    const metaFile = path.join(tmpDir, "agy-sidebar-meta.json");
    try {
      const id1 = "11110000-0000-4000-8000-000000000001";
      const id2 = "22220000-0000-4000-8000-000000000002";
      updateConversationMeta(id1, { alias: "Keep me", starred: true }, metaFile);
      updateConversationMeta(id2, { alias: "Delete me", pinned: true }, metaFile);

      removeConversationMeta(id2, metaFile);
      const reloaded = loadMeta(metaFile);
      assert.equal(reloaded.conversations[id2], undefined);
      assert.equal(reloaded.conversations[id1].alias, "Keep me");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
