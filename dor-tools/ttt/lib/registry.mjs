// What each `ttt-thread` pane shows, by Dormouse surface id, so the sidebar can find a thread
// that is already open and steer an open pane to another thread. Each entry holds that pane's
// capability, so the directory is private to the user.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export function registryDir() {
  const stateHome = process.env.XDG_STATE_HOME?.startsWith("/")
    ? process.env.XDG_STATE_HOME
    : NodePath.join(NodeOS.homedir(), ".local", "state");
  return process.env.TTT_REGISTRY_DIR || NodePath.join(stateHome, "dor-ttt", "panes");
}

/** Sessions this user's Tools borrowed, each with its owner's pid; see `sweepSessions`. */
function sessionsDir() {
  return NodePath.join(NodePath.dirname(registryDir()), "sessions");
}

export async function recordSession(sessionId) {
  const dir = sessionsDir();
  await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
  // Renamed into place, so `orphanedSessions` never reads an entry that is not written yet.
  const file = NodePath.join(dir, encodeURIComponent(sessionId));
  const temp = `${file}.${process.pid}.tmp`;
  await NodeFSP.writeFile(temp, String(process.pid), { mode: 0o600 });
  await NodeFSP.rename(temp, file);
}

export async function forgetSession(sessionId) {
  await NodeFSP.rm(NodePath.join(sessionsDir(), encodeURIComponent(sessionId)), { force: true });
}

/** Sessions whose Tool is gone, such as one Dormouse killed before its revoke finished. */
export async function orphanedSessions() {
  let names;
  try {
    names = await NodeFSP.readdir(sessionsDir());
  } catch {
    return [];
  }
  const orphans = [];
  for (const name of names) {
    if (name.endsWith(".tmp")) continue;
    const pid = Number(
      await NodeFSP.readFile(NodePath.join(sessionsDir(), name), "utf8").catch(() => ""),
    );
    if (!pidAlive(pid)) orphans.push(decodeURIComponent(name));
  }
  return orphans;
}

function entryPath(surfaceId) {
  return NodePath.join(registryDir(), `${encodeURIComponent(surfaceId)}.json`);
}

export async function writeEntry(entry) {
  const dir = registryDir();
  await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
  await NodeFSP.chmod(dir, 0o700);
  const file = entryPath(entry.surfaceId);
  const temp = `${file}.${process.pid}.tmp`;
  await NodeFSP.writeFile(temp, JSON.stringify({ ...entry, updatedAt: Date.now() }), {
    mode: 0o600,
  });
  await NodeFSP.rename(temp, file);
}

export async function readEntry(surfaceId) {
  try {
    return JSON.parse(await NodeFSP.readFile(entryPath(surfaceId), "utf8"));
  } catch {
    return null;
  }
}

export async function removeEntry(surfaceId) {
  await NodeFSP.rm(entryPath(surfaceId), { force: true });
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

/** Entries whose Tool process is still running. */
/**
 * Entries whose process runs. An entry whose process is gone stays for its pane to resume,
 * unless `listedSurfaces` is given and the pane is not among them: then it is deleted.
 */
export async function readLiveEntries(listedSurfaces = null) {
  let names;
  try {
    names = await NodeFSP.readdir(registryDir());
  } catch {
    return [];
  }
  const entries = await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map(async (name) => {
        try {
          return JSON.parse(await NodeFSP.readFile(NodePath.join(registryDir(), name), "utf8"));
        } catch {
          return null;
        }
      }),
  );
  const live = [];
  for (const entry of entries) {
    if (!entry?.surfaceId) continue;
    if (pidAlive(entry.pid)) {
      if (entry.port && entry.cap) live.push(entry);
    } else if (listedSurfaces && !listedSurfaces.has(entry.surfaceId)) {
      await removeEntry(entry.surfaceId);
    }
  }
  return live;
}
