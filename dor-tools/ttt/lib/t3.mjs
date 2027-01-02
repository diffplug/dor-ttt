// Finding the running T3 server and borrowing a session from it through the `t3` CLI.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { forgetSession, orphanedSessions, recordSession } from "./registry.mjs";

function t3Bin() {
  return process.env.TTT_T3_BIN || "t3";
}

/** Extra `t3` arguments that pick the server, such as `--base-dir` and `--dev-url` for dev. */
function t3LocationArgs() {
  const raw = process.env.TTT_T3_ARGS?.trim();
  return raw ? raw.split(/\s+/) : [];
}

export function t3StateDir() {
  return process.env.TTT_T3_STATE_DIR || NodePath.join(NodeOS.homedir(), ".t3", "userdata");
}

export function runT3(args, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      t3Bin(),
      [...args, ...t3LocationArgs()],
      { timeout: timeoutMs, env: { ...process.env, NO_COLOR: "1" } },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new Error(
              `t3 ${args.slice(0, 3).join(" ")} failed: ${String(stderr).trim() || error.message}`,
            ),
          );
        } else {
          resolve(String(stdout));
        }
      },
    );
  });
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** The running server's origin, or null when none is running. */
export async function readServerOrigin(stateDir = t3StateDir()) {
  let state;
  try {
    state = JSON.parse(
      await NodeFSP.readFile(NodePath.join(stateDir, "server-runtime.json"), "utf8"),
    );
  } catch {
    return null;
  }
  if (typeof state?.origin !== "string" || !pidAlive(state.pid)) return null;
  const origin = new URL(state.origin);
  if (origin.protocol !== "http:" && origin.protocol !== "https:") return null;
  return origin;
}

/**
 * A bearer session that never renews itself, so it ends at its TTL if this Tool dies without
 * revoking it. A live Tool issues the next one an hour before then. `grant` adds `--subject` and
 * `--scope` arguments.
 */
export async function issueSession(label, { ttl = "2h", grant = [] } = {}) {
  const out = await runT3([
    "auth",
    "session",
    "issue",
    "--json",
    "--label",
    label,
    "--ttl",
    ttl,
    ...grant,
  ]);
  const issued = JSON.parse(out);
  if (typeof issued.token !== "string" || typeof issued.sessionId !== "string") {
    throw new Error("t3 auth session issue returned no token.");
  }
  return {
    sessionId: issued.sessionId,
    token: issued.token,
    expiresAt: issued.expiresAt ? Date.parse(issued.expiresAt) : Date.now() + 2 * 3_600_000,
  };
}

export async function revokeSession(sessionId) {
  await runT3(["auth", "session", "revoke", sessionId], 10_000);
}

/**
 * Revokes in a process of its own, since the Tool exits at once. Closing a Workspace can kill it
 * before it finishes; the next Tool to start then revokes the session from the ledger.
 */
function revokeDetached(sessionId) {
  try {
    NodeChildProcess.spawn(t3Bin(), ["auth", "session", "revoke", sessionId, ...t3LocationArgs()], {
      detached: true,
      stdio: "ignore",
      env: { ...process.env, NO_COLOR: "1" },
    }).unref();
  } catch {
    // The session still ends at its TTL.
  }
}

const RENEW_BEFORE_MS = 60 * 60_000;

/** Keeps one live session and the server's origin, refreshing either when it goes stale. */
export function createT3Link(label) {
  let session = null;
  let pending = null;

  async function retire(sessionId) {
    // A session the server no longer knows needs no revoking either.
    await revokeSession(sessionId).catch(() => undefined);
    await forgetSession(sessionId);
  }

  let swept = false;
  async function refresh() {
    const origin = await readServerOrigin();
    if (!origin) throw new Error("T3 Code is not running.");
    if (!swept) {
      swept = true;
      for (const orphan of await orphanedSessions()) await retire(orphan);
    }
    const previous = session;
    const next = await issueSession(label);
    await recordSession(next.sessionId);
    session = { ...next, origin };
    if (previous) void retire(previous.sessionId);
    return session;
  }

  return {
    async current() {
      if (session && session.expiresAt - Date.now() > RENEW_BEFORE_MS) return session;
      pending ??= refresh().finally(() => {
        pending = null;
      });
      return pending;
    },
    /** After a 401: the server may have restarted on another port, or revoked the session. */
    invalidate() {
      if (session) void retire(session.sessionId);
      session = null;
    },
    close() {
      if (session) revokeDetached(session.sessionId);
      session = null;
    },
  };
}
