import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { parseReleases, pickRelease, runningT3 } from "../lib/releases.mjs";

const commit = (digit) => String(digit).repeat(40);
const releases = parseReleases({ "0.1.9": commit(9), "0.1.16": commit(1), "0.1.10": commit(0) });

test("releases are ordered by number, not by text", () => {
  assert.deepEqual(releases.map((r) => r.version), ["0.1.16", "0.1.10", "0.1.9"]);
});

for (const [running, expected, why] of [
  ["0.1.10", "0.1.10", "an exact match"],
  ["0.1.17", "0.1.16", "T3 is ahead of us"],
  ["0.1.12", "0.1.10", "a version we skipped"],
  ["0.1.16-nightly.20261211.6100", "0.1.10", "a nightly comes before its stable version"],
  ["0.1.17-nightly.20261218.6444", "0.1.16", "a nightly after our newest"],
  ["0.0.45", "0.1.9", "T3 is older than everything we have"],
  [null, "0.1.16", "T3 does not say its version"],
  ["dev", "0.1.16", "a version that is not a number"],
]) {
  test(`T3 ${running} runs ${expected}: ${why}`, () => {
    assert.equal(pickRelease(releases, running).version, expected);
  });
}

test("releases.json takes only stable versions and full commit ids", async () => {
  assert.throws(() => parseReleases({}), /lists no releases/);
  assert.throws(() => parseReleases({ "0.1.17": "upstream-v0.1.17" }), /full commit id/);
  assert.throws(() => parseReleases({ "0.1.17-nightly.1": commit(1) }), /not a stable version/);
  parseReleases(JSON.parse(await fs.readFile(new URL("../releases.json", import.meta.url), "utf8")));
});

test("a T3 server counts only while its process runs", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dor-ttt-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const write = (state) => fs.writeFile(path.join(dir, "server-runtime.json"), JSON.stringify(state));
  assert.equal(await runningT3(dir), null);
  await write({ pid: process.pid, serverVersion: "0.1.17" });
  assert.deepEqual(await runningT3(dir), { version: "0.1.17" });
  await write({ pid: process.pid });
  assert.deepEqual(await runningT3(dir), { version: null });
  await write({ pid: 2 ** 30, serverVersion: "0.1.17" });
  assert.equal(await runningT3(dir), null);
});
