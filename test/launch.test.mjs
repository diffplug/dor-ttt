import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { readReleases } from "../lib/releases.mjs";

const launch = fileURLToPath(new URL("../bin/launch.mjs", import.meta.url));
const releases = Object.fromEntries((await readReleases()).map(({ version, commit }) => [version, commit]));
const [newest, middle, oldest] = Object.keys(releases);

/** `launch.mjs chats` with a T3 state folder and a build cache, as a host runs it. */
function chats(home) {
  const child = spawnSync(process.execPath, [launch, "chats"], {
    input: '{"v":1,"verb":"list","all":false}',
    env: { ...process.env, TTT_T3_STATE_DIR: path.join(home, "t3"), XDG_CACHE_HOME: path.join(home, "cache"), TTT_CHECKOUT: "" },
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

test("chats answers at once: unavailable while T3 is down or unbuilt, else the build's own answer", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "ttt-launch-"));
  try {
    assert.deepEqual(chats(home).error, { code: "unavailable", message: "T3 Code is not running" });

    await fs.mkdir(path.join(home, "t3"));
    await fs.writeFile(path.join(home, "t3", "server-runtime.json"), JSON.stringify({ pid: process.pid, serverVersion: newest }));
    assert.match(chats(home).error.message, new RegExp(`has not built T3 Code ${newest.replaceAll(".", "\\.")} yet`));

    // A build's ttt.mjs, which sees the request as its own `chats`.
    const bin = path.join(home, "cache", "dor-ttt", releases[newest], "dor-tools", "ttt", "bin");
    await fs.mkdir(bin, { recursive: true });
    await fs.writeFile(path.join(bin, "ttt.mjs"), 'process.stdout.write(JSON.stringify({ v: 1, argv: process.argv.slice(2), key: process.env.DOR_TOOL_KEY ?? null }));\n');
    assert.deepEqual(chats(home), { v: 1, argv: ["chats"], key: null });
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});

test("chats falls back only to a build for an older T3, never a newer one", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "ttt-launch-"));
  const build = async (version) => {
    const bin = path.join(home, "cache", "dor-ttt", releases[version], "dor-tools", "ttt", "bin");
    await fs.mkdir(bin, { recursive: true });
    await fs.writeFile(path.join(bin, "ttt.mjs"), `process.stdout.write(JSON.stringify({ v: 1, build: ${JSON.stringify(version)} }));\n`);
  };
  try {
    await fs.mkdir(path.join(home, "t3"));
    await fs.writeFile(path.join(home, "t3", "server-runtime.json"), JSON.stringify({ pid: process.pid, serverVersion: middle }));
    await build(newest);
    assert.match(chats(home).error.message, new RegExp(`has not built T3 Code ${middle.replaceAll(".", "\\.")} yet`));
    await build(oldest);
    assert.deepEqual(chats(home), { v: 1, build: oldest });
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});
