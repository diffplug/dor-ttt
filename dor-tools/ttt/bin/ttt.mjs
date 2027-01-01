#!/usr/bin/env node
// T3 Code as Dor Tools (see ../README.md): `sidebar` is the thread list, `chats` answers a host's
// chat request, and `pane` is one thread, for nothing or a folder (a new thread for the working
// directory, or that folder), `<environment> <thread>`, `path <path>`, or
// `new <environment> <project> [--worktree <path>] [--branch <name>] [--env-mode local|worktree]`.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { answerChatRequest } from "../lib/chats.mjs";
import { describeFolder } from "../lib/folder.mjs";
import {
  announceDehydrate,
  announceServe,
  dor,
  inDormouse,
  reportState,
  surfaceId,
} from "../lib/host.mjs";
import { createOpener, threadPath } from "../lib/open.mjs";
import { readEntry, writeEntry } from "../lib/registry.mjs";
import { startServer } from "../lib/server.mjs";
import { openPageStorage } from "../lib/storage.mjs";
import { createT3Link } from "../lib/t3.mjs";

const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const STOP_GRACE_MS = 500;
const distDir = NodePath.resolve(
  process.env.TTT_WEB_DIST || NodePath.resolve(here, "../../../apps/web/dist"),
);
const threadTool = process.env.TTT_THREAD_TOOL || "ttt";

function usage(message) {
  if (message) console.error(message);
  console.error(
    "usage: ttt.mjs sidebar | ttt.mjs chats | ttt.mjs pane [<folder> | <environment> <thread> | new <environment> <project> [options] | path <path>]",
  );
  process.exit(2);
}

function parseNew(args) {
  const [environmentId, projectId, ...rest] = args;
  if (!environmentId || !projectId) usage("pane new needs an environment and a project.");
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const value = rest[i + 1];
    if (value === undefined) usage(`${rest[i]} needs a value.`);
    if (rest[i] === "--worktree") options.worktreePath = value;
    else if (rest[i] === "--branch") options.branch = value;
    else if (rest[i] === "--env-mode") options.envMode = value;
    else usage(`Unknown option ${rest[i]}.`);
  }
  return { environmentId, projectId, ...options };
}

/** The page a pane opens first for its arguments. */
async function launchRoute(args) {
  if (args[0] === "new")
    return `/?dornew=${encodeURIComponent(JSON.stringify(parseNew(args.slice(1))))}`;
  if (args[0] === "path") {
    const path = args[1];
    if (!path?.startsWith("/") || path.startsWith("//")) usage("pane path needs an absolute path.");
    return path;
  }
  if (args.length === 2) return threadPath(args[0], args[1]);
  if (args.length > 2) return usage();
  const cwd = NodePath.resolve(args[0] ?? ".");
  if (!(await NodeFSP.stat(cwd).catch(() => null))?.isDirectory()) usage(`${cwd} is not a folder.`);
  return `/?dorfolder=${encodeURIComponent(JSON.stringify(await describeFolder(cwd)))}`;
}

function describe(request) {
  if (request?.kind === "thread") return `thread ${request.title ?? request.threadId}`;
  if (request?.kind === "new") return `new thread in project ${request.projectId}`;
  return `page ${request?.path}`;
}

async function waitForT3(t3) {
  let announced = false;
  for (;;) {
    try {
      return await t3.current();
    } catch (error) {
      if (!announced) {
        console.log(`Waiting for T3 Code: ${error.message}`);
        announced = true;
      }
      await new Promise((done) => setTimeout(done, 3_000));
    }
  }
}

/** `chats`: one chat request on stdin, its reply on stdout (dor-tools' PROTOCOL.md -> Chat owners). */
async function answerChats() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  process.stdout.write(`${JSON.stringify(await answerChatRequest(input))}\n`);
}

async function main() {
  const [kindArg, ...args] = process.argv.slice(2);
  if (kindArg === "chats") return answerChats();
  const kind = kindArg === "sidebar" ? "sidebar" : kindArg === "pane" ? "thread" : usage();
  if (kind === "sidebar" && args.length > 0) usage("sidebar takes no arguments.");

  // Arguments are checked before a session is borrowed, so a bad launch leaves none behind.
  const launchPath = kind === "thread" ? await launchRoute(args) : "/";

  const t3 = createT3Link(
    kind === "sidebar" ? "Dormouse sidebar (dor-ttt)" : "Dormouse thread pane (dor-ttt)",
  );
  const session = await waitForT3(t3);
  console.log(`T3 Code at ${session.origin.origin}`);

  // A pane restored with the arguments it was launched with resumes the thread it last showed.
  let route = launchPath;
  const previous = kind === "thread" && surfaceId ? await readEntry(surfaceId) : null;
  if (previous?.threadId && JSON.stringify(previous.launchArgs) === JSON.stringify(args)) {
    route = previous.path;
  }

  const opener = kind === "sidebar" ? createOpener({ threadTool }) : null;
  let entry = null;
  let lastTitle = null;
  // Nothing is reported until the page says what it holds.
  let lastState = null;

  const storage = await openPageStorage();
  const server = await startServer({
    kind,
    distDir,
    t3,
    storage,
    control: async (name, body, res) => {
      if (kind === "sidebar" && name === "open") {
        console.log(`Open ${describe(body)}`);
        try {
          const plan = await opener(body);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ action: plan.action }));
        } catch (error) {
          console.error(`Could not open: ${error.message}`);
          res.writeHead(502, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: error.message }));
        }
        return;
      }
      if (kind === "thread" && name === "navigate") {
        const delivered = server.broadcast("navigate", body ?? {});
        res.writeHead(delivered > 0 ? 204 : 409);
        res.end();
        return;
      }
      if (kind === "thread" && name === "state") {
        const state = {
          dirty: body?.dirty === true,
          threadId: typeof body?.threadId === "string" ? body.threadId : null,
        };
        if (JSON.stringify(state) !== lastState) {
          lastState = JSON.stringify(state);
          reportState(state);
        }
        if (!entry) return;
        entry = {
          ...entry,
          path: typeof body?.path === "string" ? body.path : entry.path,
          environmentId: body?.environmentId ?? null,
          threadId: body?.threadId ?? null,
          title: body?.title ?? null,
        };
        await writeEntry(entry);
        const title =
          typeof body?.title === "string"
            ? body.title.trim()
            : entry.path.startsWith("/draft/")
              ? "New thread"
              : "";
        if (inDormouse && title && title !== lastTitle) {
          lastTitle = title;
          void dor(["set", surfaceId, "--title", title.slice(0, 120)]);
        }
        return;
      }
      res.writeHead(404);
      res.end();
    },
  });

  if (kind === "thread" && surfaceId) {
    entry = {
      surfaceId,
      pid: process.pid,
      port: server.port,
      cap: server.cap,
      prefix: server.prefix,
      launchArgs: args,
      path: route,
      environmentId: null,
      threadId: null,
      title: null,
    };
    await writeEntry(entry);
  }

  const path = `${server.prefix}${route}`;
  if (!announceServe({ port: server.port, path })) {
    console.log(`Not in Dormouse. Open http://127.0.0.1:${server.port}${path}`);
  } else {
    console.log(`Serving on port ${server.port}.`);
  }

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    // The arguments and the registry restore this run; its pages' storage is on disk.
    announceDehydrate();
    t3.close();
    // A closing pane's page flushes its last saves as it goes, which may land just after this.
    await new Promise((resolve) => setTimeout(resolve, STOP_GRACE_MS));
    server.close();
    await storage.settled();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("SIGHUP", stop);
}

main().catch((error) => {
  console.error(error?.stack ?? String(error));
  process.exit(1);
});
