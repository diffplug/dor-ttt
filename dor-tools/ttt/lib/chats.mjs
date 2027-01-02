// The `t3` chat owner: answers a host's chat request (dor-tools' PROTOCOL.md -> Chat owners) about
// T3 Code's threads, through the running server's MCP endpoint and a session borrowed for the one
// request. Only `fork` borrows one that can change threads.
import { issueSession, readServerOrigin, revokeSession } from "./t3.mjs";

const PAGE = 100;
const MAX_REREADS = 10;
const MAX_ITEM_CHARS = 20_000;
const TOOL_LINE = 200;
const SESSION_TTL = "10m";
const MCP_PROTOCOL = "2025-06-18";
const VERBS = new Set(["list", "show", "read", "fork"]);
const CHAT_ID = /^[\w.:-]{1,256}$/;
const TOOL_ITEMS = new Set([
  "command_execution",
  "dynamic_tool",
  "file_change",
  "file_search",
  "web_search",
  "subagent",
]);

/** A failure the reply names by its protocol code. */
export class ChatError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** A T3 tool's own refusal, by its `OrchestratorMcpFailure` code. */
export class T3ToolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** The reply to one request's text, as the object to write; never throws. */
export async function answerChatRequest(input, connect = connectMcp) {
  let request;
  try {
    request = JSON.parse(input);
  } catch {
    request = null;
  }
  const valid =
    request?.v === 1 &&
    VERBS.has(request.verb) &&
    (request.verb === "list" || CHAT_ID.test(request.id ?? ""));
  if (!valid) return { v: 1, error: { code: "failed", message: "not a chat request" } };
  try {
    return { v: 1, ...(await answer(request, connect)) };
  } catch (error) {
    return {
      v: 1,
      error: { code: error instanceof ChatError ? error.code : "failed", message: error.message },
    };
  }
}

async function answer(request, connect) {
  const session = await connect(request.verb === "fork");
  if (!session) throw new ChatError("unavailable", "T3 Code is not running");
  try {
    const environment = await session
      .call("t3_environment_read", {})
      .then((read) => read.environmentId);
    if (typeof environment !== "string") throw new Error("T3 Code named no environment");
    const chat = (thread, roots) => threadChat(thread, roots, environment);
    if (request.verb === "list") {
      const args = { allProjects: true, includeSubagents: request.all === true };
      // T3 lists archived threads only when asked, and they are chats a person started too.
      const [roots, active, archived] = await Promise.all([
        projectRoots(session),
        everyThread(session, args),
        everyThread(session, { ...args, archived: true }),
      ]);
      return { chats: newestOnce([...active, ...archived]).map((thread) => chat(thread, roots)) };
    }
    const id =
      request.verb === "fork"
        ? await session.call("t3_thread_transfer", { action: "fork", threadId: request.id }).then(
            (forked) => forked.targetThreadId,
            (error) => {
              if (error instanceof T3ToolError && error.code === "thread_not_found") {
                throw new ChatError("not_found", `T3 Code has no thread ${request.id}`);
              }
              throw error;
            },
          )
        : request.id;
    if (typeof id !== "string")
      throw new Error(`T3 Code did not say where the fork of ${request.id} is`);
    const thread = await readThread(session, id);
    if (!thread) {
      if (request.verb === "show") return { chat: null };
      throw new ChatError("not_found", `T3 Code has no thread ${id}`);
    }
    const found = chat(thread, await projectRoots(session));
    if (request.verb !== "read") return { chat: found };
    return { chat: found, messages: await readMessages(session, id) };
  } finally {
    await session.close().catch(() => undefined);
  }
}

async function readThread(session, threadId) {
  const read = await session
    .call("t3_thread_read", { threadId, view: "activity", limit: 1, runLimit: 1 })
    .catch((error) => {
      if (error instanceof T3ToolError && error.code === "thread_not_found") return null;
      throw error;
    });
  return read && isRecord(read.thread) ? read.thread : null;
}

/** Every message, oldest first: T3 pages newest first, each page oldest item first. */
async function readMessages(session, threadId) {
  const pagesRead = [];
  let before;
  for (;;) {
    const read = await session.call("t3_thread_read", {
      threadId,
      view: "activity",
      limit: PAGE,
      runLimit: 1,
      maxCharsPerItem: MAX_ITEM_CHARS,
      ...(before === undefined ? {} : { beforePosition: before }),
    });
    const items = Array.isArray(read.items) ? read.items.filter(isRecord) : [];
    pagesRead.unshift(items.flatMap(itemMessage));
    const earlier = read.earlierPosition;
    if (typeof earlier !== "number" || (before !== undefined && earlier >= before)) break;
    before = earlier;
  }
  return pagesRead.flat();
}

/**
 * Every thread's row, some more than once. T3's cursor is an offset into a newest-first list, so
 * the list shifts while this pages. A thread that changes moves to the front, past what was read: read
 * the front again. A thread that leaves moves later ones up: so each page starts on the last row
 * read, and one that starts past it is read again from earlier.
 */
async function everyThread(session, args) {
  const rows = [];
  let cursor = 0;
  let resume = false;
  for (let rereads = 0; ;) {
    const result = await session.call("t3_thread_list", { ...args, limit: PAGE, cursor });
    const page = Array.isArray(result.threads) ? result.threads.filter(isRecord) : [];
    const skipped = resume && (page.length === 0 || sortsAfter(page[0], rows.at(-1)));
    if (skipped && rereads++ < MAX_REREADS) {
      cursor = Math.max(0, cursor - PAGE + 1);
      continue;
    }
    rows.push(...page);
    const next = result.nextCursor;
    if (typeof next !== "number" || next <= cursor) break;
    resume = next - 1 > cursor;
    cursor = resume ? next - 1 : next;
  }
  if (rows.length > PAGE) {
    const front = await session.call("t3_thread_list", { ...args, limit: PAGE });
    if (Array.isArray(front.threads)) rows.unshift(...front.threads.filter(isRecord));
  }
  return rows;
}

/** Each thread once, as its newest row says. */
function newestOnce(rows) {
  const newest = new Map();
  for (const row of rows) {
    const kept = newest.get(row.threadId);
    if (!kept || String(row.updatedAt) > String(kept.updatedAt)) newest.set(row.threadId, row);
  }
  return [...newest.values()];
}

/** Whether T3's thread list puts `a` after `b`: newest first, then by id descending. */
function sortsAfter(a, b) {
  const order =
    String(b.updatedAt).localeCompare(String(a.updatedAt)) ||
    String(b.threadId).localeCompare(String(a.threadId));
  return order > 0;
}

/** Every page of a cursor-paged list tool's `field`. */
async function pages(session, tool, field, args) {
  const rows = [];
  const seen = new Set();
  let cursor;
  for (;;) {
    const result = await session.call(tool, {
      ...args,
      limit: PAGE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (Array.isArray(result[field])) rows.push(...result[field].filter(isRecord));
    cursor = result.nextCursor;
    // A cursor T3 gave before would page forever.
    if ((typeof cursor !== "number" && typeof cursor !== "string") || seen.has(cursor)) break;
    seen.add(cursor);
  }
  return rows;
}

async function projectRoots(session) {
  const projects = await pages(session, "t3_project_list", "projects", {});
  return new Map(
    projects.flatMap((project) =>
      typeof project.id === "string" && typeof project.workspaceRoot === "string"
        ? [[project.id, project.workspaceRoot]]
        : [],
    ),
  );
}

/** A thread as a chat: in its project's folder, a person's unless a provider's subagent. */
function threadChat(thread, roots, environment) {
  const id = String(thread.threadId);
  return {
    id,
    title: typeof thread.title === "string" && thread.title !== "" ? thread.title : null,
    cwd: (typeof thread.projectId === "string" && roots.get(thread.projectId)) || null,
    updated: typeof thread.updatedAt === "string" ? thread.updatedAt : new Date(0).toISOString(),
    parent: typeof thread.parentThreadId === "string" ? thread.parentThreadId : null,
    subagent: thread.relationshipToParent === "subagent",
    open: [environment, id],
  };
}

/** A timeline item as `read` shows it: the messages, a recap, and one line per tool call. */
function itemMessage(item) {
  const text =
    typeof item.text === "string" ? `${item.text}${item.textTruncated === true ? "…" : ""}` : null;
  if (item.type === "user_message" && text) return [{ role: "user", text }];
  if (item.type === "assistant_message" && text) return [{ role: "assistant", text }];
  if (item.type === "compaction" && text) return [{ role: "summary", text }];
  if (typeof item.type !== "string" || !TOOL_ITEMS.has(item.type)) return [];
  const line = [item.title, item.commandInput, text].find(
    (value) => typeof value === "string" && value.trim() !== "",
  );
  return [{ role: "tool", text: (line ?? item.type).trim().split("\n", 1)[0].slice(0, TOOL_LINE) }];
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A session from `t3 auth session issue`, revoked on close, over T3's streamable HTTP MCP
 * endpoint; null when T3 is not running.
 */
export async function connectMcp(operate) {
  const origin = await readServerOrigin();
  if (!origin) return null;
  const scopes = ["orchestration:read", ...(operate ? ["orchestration:operate"] : [])].flatMap(
    (scope) => ["--scope", scope],
  );
  const { sessionId, token } = await issueSession("Dormouse dor chat (dor-ttt)", {
    ttl: SESSION_TTL,
    grant: ["--subject", "mcp-client", ...scopes],
  });
  const endpoint = new URL("/mcp", origin);
  let mcpSession = null;
  let nextId = 1;
  const headers = () => ({
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...(mcpSession ? { "mcp-session-id": mcpSession, "mcp-protocol-version": MCP_PROTOCOL } : {}),
  });
  const rpc = async (method, params, notify = false) => {
    const id = notify ? undefined : nextId++;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params }),
    });
    mcpSession ??= response.headers.get("mcp-session-id");
    if (!response.ok && response.status !== 202) {
      throw new Error(
        `T3 Code's MCP endpoint answered ${response.status}: ${(await response.text()).slice(0, 200)}`,
      );
    }
    if (notify) return {};
    const reply = rpcReply(await response.text(), response.headers.get("content-type") ?? "", id);
    if (isRecord(reply.error))
      throw new Error(`T3 Code refused ${method}: ${String(reply.error.message)}`);
    return isRecord(reply.result) ? reply.result : {};
  };
  const revoke = () => revokeSession(sessionId);
  try {
    await rpc("initialize", {
      protocolVersion: MCP_PROTOCOL,
      capabilities: {},
      clientInfo: { name: "dor-ttt", version: "1" },
    });
    await rpc("notifications/initialized", {}, true);
  } catch (error) {
    await revoke().catch(() => undefined);
    throw error;
  }
  return {
    async call(tool, args) {
      const result = await rpc("tools/call", { name: tool, arguments: args });
      const content = isRecord(result.structuredContent) ? result.structuredContent : {};
      if (result.isError !== true) return content;
      // A refusal is an `OrchestratorMcpFailure`, structured or as the text's JSON.
      const text = Array.isArray(result.content)
        ? result.content
            .filter(isRecord)
            .map((part) => part.text)
            .filter((part) => typeof part === "string")
            .join("\n")
        : "";
      let failure = content.code === undefined ? null : content;
      try {
        failure ??= JSON.parse(text);
      } catch {
        // Plain text.
      }
      const { code, message } = isRecord(failure) ? failure : {};
      throw new T3ToolError(
        typeof code === "string" ? code : "error",
        `T3 Code: ${typeof message === "string" ? message : text || `${tool} failed`}`,
      );
    },
    async close() {
      if (mcpSession) {
        await fetch(endpoint, { method: "DELETE", headers: headers() }).catch(() => undefined);
      }
      await revoke();
    },
  };
}

/** The JSON-RPC response to `id`, from a JSON body or an SSE stream's `data:` events. */
function rpcReply(body, contentType, id) {
  const messages = contentType.includes("text/event-stream")
    ? body
        .split(/\r?\n\r?\n/)
        .map((event) =>
          event
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n"),
        )
        .filter(Boolean)
    : [body];
  for (const message of messages) {
    try {
      const parsed = JSON.parse(message);
      const found = (Array.isArray(parsed) ? parsed : [parsed]).find(
        (entry) => isRecord(entry) && entry.id === id,
      );
      if (isRecord(found)) return found;
    } catch {
      // Not JSON: not the reply.
    }
  }
  throw new Error("T3 Code's MCP endpoint sent no reply");
}
