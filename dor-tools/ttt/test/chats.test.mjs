import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

import { answerChatRequest, T3ToolError } from "../lib/chats.mjs";

/** A T3 server, as its MCP tools answer: one project, a thread, its subagent, and an import. */
function fakeT3({ items = [] } = {}) {
  const calls = [];
  let open = 0;
  const thread = (threadId, updatedAt, extra = {}) => ({
    threadId,
    projectId: "p1",
    title: `Thread ${threadId}`,
    updatedAt,
    parentThreadId: null,
    relationshipToParent: null,
    ...extra,
  });
  const threads = [
    thread("mcp:new", "2026-12-17T12:05:00.000Z"),
    thread("sub", "2026-12-17T12:04:00.000Z", {
      parentThreadId: "mcp:new",
      relationshipToParent: "subagent",
    }),
    thread("import:codex:old", "2026-12-17T12:00:00.000Z"),
  ];
  const tools = {
    t3_project_list: () => ({ projects: [{ id: "p1", workspaceRoot: "/repo" }], nextCursor: null }),
    // One thread a page, so a listing follows the cursor.
    t3_thread_list: (args) => {
      const rows = args.includeSubagents
        ? threads
        : threads.filter((row) => row.relationshipToParent !== "subagent");
      const at = args.cursor ?? 0;
      return { threads: rows.slice(at, at + 1), nextCursor: at + 1 < rows.length ? at + 1 : null };
    },
    t3_thread_read: (args) => {
      const found = threads.find((row) => row.threadId === args.threadId);
      if (!found) throw new T3ToolError("thread_not_found", "no such thread");
      // Newest first, as T3 pages: two items, oldest first, and where the earlier ones end.
      const older = items.filter((item) => item.position < (args.beforePosition ?? Infinity));
      const page = older.slice(-(args.limit === 1 ? 1 : 2));
      return {
        thread: found,
        items: page,
        ...(older.length > page.length ? { earlierPosition: page[0].position } : {}),
      };
    },
    t3_environment_read: () => ({ environmentId: "env-1" }),
    t3_thread_transfer: (args) => {
      if (!threads.some((row) => row.threadId === args.threadId)) {
        throw new T3ToolError("thread_not_found", "no such thread");
      }
      threads.push(thread(`fork-of-${args.threadId}`, "2026-12-17T12:06:00.000Z"));
      return { targetThreadId: `fork-of-${args.threadId}` };
    },
  };
  const connect = async (operate) => {
    open++;
    return {
      async call(tool, args) {
        calls.push([tool, operate]);
        return tools[tool](args);
      },
      async close() {
        open--;
      },
    };
  };
  return { connect, calls, open: () => open };
}

const ask = (t3, request) => answerChatRequest(JSON.stringify({ v: 1, ...request }), t3.connect);

NodeTest.test(
  "list keeps each thread once when one moves to the front while it pages",
  async () => {
    const at = (minute) => new Date(Date.UTC(2026, 11, 17, 12, minute)).toISOString();
    const threads = Array.from({ length: 150 }, (_, i) => ({
      threadId: `t${i}`,
      updatedAt: at(150 - i),
    }));
    const tools = {
      t3_environment_read: () => ({ environmentId: "env-1" }),
      t3_project_list: () => ({ projects: [], nextCursor: null }),
      t3_thread_list: ({ cursor = 0, limit }) => {
        // A turn ends in t120 between the first page and the second, so every later row moves down.
        if (cursor > 0 && threads[0].threadId !== "t120") {
          threads.unshift({ ...threads.splice(120, 1)[0], updatedAt: at(200) });
        }
        const end = cursor + limit;
        return {
          threads: threads.slice(cursor, end),
          nextCursor: end < threads.length ? end : null,
        };
      },
    };
    const connect = async () => ({
      call: async (tool, args) => tools[tool](args),
      close: async () => undefined,
    });
    const { chats } = await answerChatRequest('{"v":1,"verb":"list"}', connect);
    NodeAssert.equal(chats.length, 150);
    NodeAssert.equal(new Set(chats.map((chat) => chat.id)).size, 150);
    NodeAssert.equal(chats.find((chat) => chat.id === "t120").updated, at(200));
  },
);

for (const gone of ["t10", "t198"]) {
  NodeTest.test(`list keeps every thread when ${gone} leaves the list while it pages`, async () => {
    const at = (minute) => new Date(Date.UTC(2026, 11, 17, 12, minute)).toISOString();
    const threads = Array.from({ length: 250 }, (_, i) => ({
      threadId: `t${i}`,
      updatedAt: at(250 - i),
    }));
    const tools = {
      t3_environment_read: () => ({ environmentId: "env-1" }),
      t3_project_list: () => ({ projects: [], nextCursor: null }),
      t3_thread_list: ({ cursor = 0, limit }) => {
        // It is archived while the third page is read, past the front that is read again.
        const index = threads.findIndex((thread) => thread.threadId === gone);
        if (cursor > 150 && index >= 0) threads.splice(index, 1);
        const end = cursor + limit;
        return {
          threads: threads.slice(cursor, end),
          nextCursor: end < threads.length ? end : null,
        };
      },
    };
    const connect = async () => ({
      call: async (tool, args) => tools[tool](args),
      close: async () => undefined,
    });
    const { chats } = await answerChatRequest('{"v":1,"verb":"list"}', connect);
    const ids = new Set(chats.map((chat) => chat.id));
    NodeAssert.equal(ids.size, chats.length);
    for (const thread of threads) NodeAssert.ok(ids.has(thread.threadId), thread.threadId);
  });
}

NodeTest.test("list answers archived threads too, each once", async () => {
  const row = (threadId, updatedAt, extra = {}) => ({ threadId, updatedAt, ...extra });
  const tools = {
    t3_environment_read: () => ({ environmentId: "env-1" }),
    t3_project_list: () => ({ projects: [], nextCursor: null }),
    // Unarchived while listing: the archived list still has it, older.
    t3_thread_list: ({ archived }) => ({
      threads: archived
        ? [
            row("old", "2026-12-01T00:00:00.000Z", { archivedAt: "2026-12-02T00:00:00.000Z" }),
            row("back", "2026-12-03T00:00:00.000Z"),
          ]
        : [row("back", "2026-12-10T00:00:00.000Z"), row("new", "2026-12-09T00:00:00.000Z")],
      nextCursor: null,
    }),
  };
  const connect = async () => ({
    call: async (tool, args) => tools[tool](args),
    close: async () => undefined,
  });
  const { chats } = await answerChatRequest('{"v":1,"verb":"list"}', connect);
  NodeAssert.deepEqual(
    chats.map((chat) => [chat.id, chat.updated]),
    [
      ["back", "2026-12-10T00:00:00.000Z"],
      ["new", "2026-12-09T00:00:00.000Z"],
      ["old", "2026-12-01T00:00:00.000Z"],
    ],
  );
});

NodeTest.test("list answers T3's threads as chats, each opening its ttt pane", async () => {
  const t3 = fakeT3();
  const { chats } = await ask(t3, { verb: "list", all: false });
  NodeAssert.deepEqual(chats[0], {
    id: "mcp:new",
    title: "Thread mcp:new",
    cwd: "/repo",
    updated: "2026-12-17T12:05:00.000Z",
    parent: null,
    subagent: false,
    open: ["env-1", "mcp:new"],
  });
  NodeAssert.deepEqual(
    chats.map((chat) => chat.id),
    ["mcp:new", "import:codex:old"],
  );
  const all = await ask(t3, { verb: "list", all: true });
  NodeAssert.deepEqual(
    all.chats.map((chat) => [chat.id, chat.parent, chat.subagent]),
    [
      ["mcp:new", null, false],
      ["sub", "mcp:new", true],
      ["import:codex:old", null, false],
    ],
  );
  NodeAssert.equal(t3.open(), 0, "every session is closed");
});

NodeTest.test(
  "read gives every message oldest first, with a recap and one line per tool call",
  async () => {
    const t3 = fakeT3({
      items: [
        { position: 0, type: "user_message", text: "ask" },
        { position: 1, type: "reasoning", text: "hidden" },
        { position: 2, type: "command_execution", commandInput: "git status\n--short" },
        { position: 3, type: "assistant_message", text: "long answer", textTruncated: true },
        { position: 4, type: "compaction", text: "what came before" },
        { position: 5, type: "file_change", title: "Edited a.ts", text: "a.ts\n+1 -0" },
      ],
    });
    const read = await ask(t3, { verb: "read", id: "mcp:new" });
    NodeAssert.equal(read.chat.id, "mcp:new");
    NodeAssert.deepEqual(read.messages, [
      { role: "user", text: "ask" },
      { role: "tool", text: "git status" },
      { role: "assistant", text: "long answer…" },
      { role: "summary", text: "what came before" },
      { role: "tool", text: "Edited a.ts" },
    ]);
  },
);

NodeTest.test(
  "show finds nothing for an unknown thread; only fork may change threads",
  async () => {
    const t3 = fakeT3();
    NodeAssert.deepEqual(await ask(t3, { verb: "show", id: "missing" }), { v: 1, chat: null });
    NodeAssert.equal((await ask(t3, { verb: "read", id: "missing" })).error.code, "not_found");
    NodeAssert.equal((await ask(t3, { verb: "fork", id: "missing" })).error.code, "not_found");
    const forked = await ask(t3, { verb: "fork", id: "mcp:new" });
    NodeAssert.deepEqual(forked.chat.open, ["env-1", "fork-of-mcp:new"]);
    NodeAssert.deepEqual(
      [...new Set(t3.calls.filter(([, operate]) => operate).map(([tool]) => tool))].sort(),
      ["t3_environment_read", "t3_project_list", "t3_thread_read", "t3_thread_transfer"],
    );
    NodeAssert.equal(
      (await answerChatRequest('{"v":1,"verb":"read","id":"a/b"}', t3.connect)).error.code,
      "failed",
    );
  },
);

NodeTest.test("the chats command answers unavailable while no T3 runs", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ttt-chats-"));
  try {
    const bin = NodeURL.fileURLToPath(new URL("../bin/ttt.mjs", import.meta.url));
    const child = NodeChildProcess.spawnSync(process.execPath, [bin, "chats"], {
      input: '{"v":1,"verb":"list","all":false}',
      env: { ...process.env, TTT_T3_STATE_DIR: dir, DOR_TOOL_KEY: "" },
      encoding: "utf8",
      timeout: 20_000,
    });
    NodeAssert.equal(child.status, 0, child.stderr);
    NodeAssert.deepEqual(JSON.parse(child.stdout), {
      v: 1,
      error: { code: "unavailable", message: "T3 Code is not running" },
    });
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});
