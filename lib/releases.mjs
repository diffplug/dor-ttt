// Which approved build goes with the T3 Code that is running.
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { pidAlive } from "./pid.mjs";

function parse(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-[^+]+)?(\+.*)?$/.exec(version);
  return match && { numbers: match.slice(1, 4).map(Number), prerelease: Boolean(match[4]) };
}

function compareNumbers(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** releases.json as `{ version, commit }`, newest first. Throws on anything but full commit ids. */
export function parseReleases(json) {
  const releases = Object.entries(json).map(([version, commit]) => {
    const parsed = parse(version);
    if (!parsed || parsed.prerelease) throw new Error(`releases.json: ${version} is not a stable version.`);
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`releases.json: ${version} needs a full commit id.`);
    return { version, commit, numbers: parsed.numbers };
  });
  if (releases.length === 0) throw new Error("releases.json lists no releases.");
  return releases
    .sort((a, b) => compareNumbers(b.numbers, a.numbers))
    .map(({ version, commit }) => ({ version, commit }));
}

/** The approved releases, from this checkout's releases.json. */
export async function readReleases() {
  return parseReleases(
    JSON.parse(await fs.readFile(new URL("../releases.json", import.meta.url), "utf8")),
  );
}

/**
 * The newest release no newer than `running`, else the oldest one. A nightly comes before the
 * stable version it is named for, so 0.1.18-nightly takes 0.1.17.
 */
export function pickRelease(releases, running) {
  const target = running ? parse(running) : null;
  if (!target) return releases[0];
  return (
    releases.find(({ version }) => {
      const order = compareNumbers(parse(version).numbers, target.numbers);
      return order < 0 || (order === 0 && !target.prerelease);
    }) ?? releases.at(-1)
  );
}

/** The running T3 server as `{ version }`, or null when none runs. T3 may not say its version. */
export async function runningT3(
  stateDir = process.env.TTT_T3_STATE_DIR || path.join(os.homedir(), ".t3", "userdata"),
) {
  try {
    const state = JSON.parse(await fs.readFile(path.join(stateDir, "server-runtime.json"), "utf8"));
    if (!pidAlive(state.pid)) return null;
    return { version: typeof state.serverVersion === "string" ? state.serverVersion : null };
  } catch {
    return null;
  }
}
