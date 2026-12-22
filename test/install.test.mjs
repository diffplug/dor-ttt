import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { ensureBuild, findBuilt } from "../lib/install.mjs";

const release = { version: "0.1.16", commit: "a".repeat(40) };

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dor-ttt-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const calls = [];
  const build = async ({ commit, source, output }) => {
    calls.push(commit);
    await fs.mkdir(source, { recursive: true });
    await fs.mkdir(output, { recursive: true });
    await new Promise((done) => setTimeout(done, 50));
    await fs.writeFile(path.join(output, "done"), commit);
  };
  return { root, calls, options: { root, build, log() {}, pollMs: 5 } };
}

test("panes that start together share one build, and later ones reuse it", async (t) => {
  const { root, calls, options } = await setup(t);
  const folders = await Promise.all([1, 2, 3].map(() => ensureBuild(release, options)));
  folders.push(await ensureBuild(release, options));
  assert.deepEqual(new Set(folders), new Set([path.join(root, release.commit)]));
  assert.equal(calls.length, 1);
  assert.deepEqual(await fs.readdir(root), [release.commit]);
});

test("a failed build leaves nothing behind, and the next launch tries again", async (t) => {
  const { root, options } = await setup(t);
  const build = async ({ output }) => {
    await fs.mkdir(output, { recursive: true });
    throw new Error("no network");
  };
  await assert.rejects(ensureBuild(release, { ...options, build }), /no network/);
  assert.deepEqual(await fs.readdir(root), []);
  await ensureBuild(release, options);
});

test("a build whose pane was killed does not block the next one", async (t) => {
  const { root, options } = await setup(t);
  await fs.writeFile(path.join(root, `${release.commit}.lock`), String(2 ** 30));
  await fs.mkdir(path.join(root, `${release.commit}.${2 ** 30}-x1`, "output", "half"), { recursive: true });
  await fs.mkdir(path.join(root, `${release.commit}.tmp`, "output", "half"), { recursive: true });
  const folder = await ensureBuild(release, options);
  assert.deepEqual(await fs.readdir(folder), ["done"]);
  assert.deepEqual(await fs.readdir(root), [release.commit]);
});

test("the fallback is the newest build on disk", async (t) => {
  const { root, options } = await setup(t);
  const newer = { version: "0.1.17", commit: "b".repeat(40) };
  assert.equal(await findBuilt([newer, release], root), null);
  await ensureBuild(release, options);
  assert.equal((await findBuilt([newer, release], root)).release, release);
});

test("a pane that broke the lock while another built does not wreck that build", async (t) => {
  // Two launchers can both judge a dead pane's lock stale. The second then removes the lock the
  // first just took and builds alongside it. Simulate that second launcher mid-build.
  const { root, options } = await setup(t);
  const lock = path.join(root, `${release.commit}.lock`);
  const build = async ({ commit, source, output }) => {
    await fs.rm(lock);
    await ensureBuild(release, options);
    await options.build({ commit, source, output });
  };
  const folder = await ensureBuild(release, { ...options, build });
  assert.equal(folder, path.join(root, release.commit));
  assert.deepEqual(await fs.readdir(folder), ["done"]);
  assert.deepEqual(await fs.readdir(root), [release.commit]);
});
