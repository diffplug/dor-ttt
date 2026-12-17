// Carries out the sidebar's open requests in Dormouse, one at a time.
import * as NodeHttp from "node:http";
import * as NodeFSP from "node:fs/promises";

import { dor } from "./host.mjs";
import { planOpen } from "./placement.mjs";
import { readLiveEntries } from "./registry.mjs";

export function threadPath(environmentId, threadId) {
  return `/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;
}

/** The `ttt-thread` arguments that open a request in a new pane. */
export function paneArgs(request) {
  switch (request.kind) {
    case "thread":
      return [request.environmentId, request.threadId];
    case "new":
      return [
        "new",
        request.environmentId,
        request.projectId,
        ...(request.worktreePath ? ["--worktree", request.worktreePath] : []),
        ...(request.branch ? ["--branch", request.branch] : []),
        ...(request.envMode ? ["--env-mode", request.envMode] : []),
      ];
    case "path":
      return ["path", request.path];
    default:
      throw new Error(`Unknown request kind: ${request.kind}`);
  }
}

/** What a pane already running is told, to show the request without restarting. */
function steerBody(request) {
  switch (request.kind) {
    case "thread":
      return { path: threadPath(request.environmentId, request.threadId) };
    case "new":
      return {
        newThread: {
          environmentId: request.environmentId,
          projectId: request.projectId,
          worktreePath: request.worktreePath ?? null,
          branch: request.branch ?? null,
          envMode: request.envMode ?? null,
        },
      };
    default:
      return { path: request.path };
  }
}

function postToPane(pane, body) {
  return new Promise((resolve) => {
    const payload = JSON.stringify(body);
    const req = NodeHttp.request(
      {
        hostname: "127.0.0.1",
        port: pane.port,
        method: "POST",
        path: `${pane.prefix}/~ttt/navigate`,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
        },
        timeout: 5_000,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode === 204 || res.statusCode === 200);
      },
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => req.destroy());
    req.end(payload);
  });
}

async function isDirectory(path) {
  if (!path) return false;
  try {
    return (await NodeFSP.stat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function must(args) {
  const result = await dor(args);
  if (!result.ok) {
    const reason = result.json?.error?.message ?? result.json?.message ?? result.stderr;
    throw new Error(`dor ${args.slice(0, 2).join(" ")}: ${reason || "failed"}`);
  }
  return result.json;
}

async function revealSurface(plan) {
  if (plan.switchWorkspace) await must(["workspace", "switch", plan.workspaceId]);
  if (plan.minimized) {
    await must(["set", plan.surfaceId, "--view", "paned", "--workspace", plan.workspaceId]);
  }
  await must(["set", plan.surfaceId, "--focus", "--workspace", plan.workspaceId]);
}

async function createPane(plan, request, threadTool) {
  if (plan.switchWorkspace) await must(["workspace", "switch", plan.workspaceId]);
  const cwd = request.kind === "path" ? null : request.cwd;
  const placement = ["--global", "--focus", "--workspace", plan.workspaceId];
  if (await isDirectory(cwd)) placement.push("--cwd", cwd);
  return must(["tool", ...placement, threadTool, "--", ...paneArgs(request)]);
}

export function createOpener({ threadTool }) {
  let queue = Promise.resolve();

  async function openOnce(request) {
    const listed = await dor(["list", "--all"]);
    if (!listed.json?.workspaces) {
      throw new Error(`dor list failed: ${listed.stderr || "no workspaces"}`);
    }
    const panes = await readLiveEntries(new Set(listed.json.surfaces.map((surface) => surface.id)));
    const plan = planOpen({ listing: listed.json, panes, request });
    switch (plan.action) {
      case "reveal":
        await revealSurface(plan);
        return plan;
      case "steer":
        if (await postToPane(plan.pane, steerBody(request))) {
          await revealSurface(plan);
          return plan;
        }
        // The pane stopped listening between the listing and now: open a new one.
        await createPane(plan, request, threadTool);
        return { ...plan, action: "create" };
      case "create":
        await createPane(plan, request, threadTool);
        return plan;
      default:
        return plan;
    }
  }

  return (request) => {
    const next = queue.then(() => openOnce(request));
    queue = next.catch(() => undefined);
    return next;
  };
}
