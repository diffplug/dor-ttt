// Builds one approved commit, once, and keeps only what the Tool runs from.
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { pidAlive } from "./pid.mjs";

const REPOSITORY = "https://github.com/diffplug/dor-ttt.git";

export function buildsDir() {
  const cache = process.env.XDG_CACHE_HOME?.startsWith("/")
    ? process.env.XDG_CACHE_HOME
    : path.join(os.homedir(), ".cache");
  return path.join(cache, "dor-ttt");
}

const exists = (file) => fs.access(file).then(() => true, () => false);

/** Runs a command in the pane, so its output shows, and fails if it does. */
function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: "inherit",
      shell: process.platform === "win32", // pnpm is a .cmd there
    });
    child.on("error", (error) =>
      reject(error.code === "ENOENT" ? new Error(`${command} is not on your PATH.`) : error),
    );
    child.on("exit", (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`${command} ${args[0]} failed (${signal ?? code}).`)),
    );
  });
}

/** Fetches exactly `commit` into `source`, builds the web app, and copies the result to `output`. */
export async function buildFromSource({ commit, source, output }) {
  await fs.mkdir(source, { recursive: true });
  await run("git", ["init", "--quiet"], source);
  await run("git", ["fetch", "--quiet", "--depth", "1", REPOSITORY, commit], source);
  await run("git", ["checkout", "--quiet", "--detach", commit], source);
  await run("pnpm", ["install", "--frozen-lockfile", "--filter", "@t3tools/web..."], source);
  await run("pnpm", ["run", "build"], path.join(source, "apps", "web"));

  // The Tool finds the web app by this relative layout.
  const tool = path.join("dor-tools", "ttt");
  const dist = path.join("apps", "web", "dist");
  await fs.cp(path.join(source, tool), path.join(output, tool), { recursive: true });
  await fs.cp(path.join(source, dist), path.join(output, dist), {
    recursive: true,
    filter: (file) => !file.endsWith(".map"),
  });
}

async function lockOwnerGone(lock) {
  const text = await fs.readFile(lock, "utf8").catch(() => null);
  if (text === null) return false; // just released; the next attempt takes it
  const pid = Number(text);
  if (!pid) {
    // Created but not written yet, unless its owner died in between.
    const stat = await fs.stat(lock).catch(() => null);
    return stat !== null && Date.now() - stat.mtimeMs > 5_000;
  }
  return !pidAlive(pid);
}

/**
 * Removes work folders of `commit` whose builder has died. Each is `<commit>.<pid>-<random>`;
 * `<commit>.tmp` is the single shared one that earlier launchers used.
 */
async function removeAbandonedWork(root, commit) {
  for (const name of await fs.readdir(root)) {
    if (!name.startsWith(`${commit}.`)) continue;
    const rest = name.slice(commit.length + 1);
    const owner = /^(\d+)-[^.]+$/.exec(rest);
    if (rest === "tmp" || (owner && !pidAlive(Number(owner[1])))) {
      await fs.rm(path.join(root, name), { recursive: true, force: true });
    }
  }
}

/**
 * The folder holding `commit`'s build, building it first if needed. Dormouse can restore the
 * sidebar and several panes at once: one builds and the rest wait for it.
 */
export async function ensureBuild(
  { commit, version },
  { root = buildsDir(), build = buildFromSource, log = console.log, pollMs = 500 } = {},
) {
  const built = path.join(root, commit);
  const lock = `${built}.lock`;
  await fs.mkdir(root, { recursive: true });

  for (let waiting = false; ; ) {
    if (await exists(built)) return built;
    try {
      await fs.writeFile(lock, String(process.pid), { flag: "wx" });
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    if (await lockOwnerGone(lock)) {
      await fs.rm(lock, { force: true });
      continue;
    }
    if (!waiting) log(`Another pane is building T3 Code ${version}'s web UI. Waiting for it.`);
    waiting = true;
    await new Promise((done) => setTimeout(done, pollMs));
  }

  // Two panes can both judge a dead pane's lock stale, and then both build. Each builds in a
  // folder of its own, so neither can delete the other's work, and the first to finish wins.
  let work;
  try {
    // The last holder may have finished between the check and the lock.
    if (await exists(built)) return built;
    await removeAbandonedWork(root, commit);
    log(`Building T3 Code ${version}'s web UI. This happens once per version.`);
    work = await fs.mkdtemp(`${built}.${process.pid}-`);
    const output = path.join(work, "output");
    await build({ commit, source: path.join(work, "source"), output });
    // A rename, so a folder at `built` is always a whole build.
    try {
      await fs.rename(output, built);
    } catch (error) {
      if (!(await exists(built))) throw error;
    }
    return built;
  } finally {
    if (work) await fs.rm(work, { recursive: true, force: true });
    // Only our own lock: another pane may have taken it over.
    if ((await fs.readFile(lock, "utf8").catch(() => null)) === String(process.pid)) {
      await fs.rm(lock, { force: true });
    }
  }
}

/** The first of `releases` that is already built, for when a build fails; with `needs`, the first
 *  whose build has that file. */
export async function findBuilt(releases, root = buildsDir(), needs = "") {
  for (const release of releases) {
    const folder = path.join(root, release.commit);
    if (await exists(path.join(folder, needs))) return { release, folder };
  }
  return null;
}
