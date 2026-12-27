import * as NodeAssert from "node:assert/strict";
import * as NodeChild from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

const registryUrl = new URL("../lib/registry.mjs", import.meta.url).href;

NodeTest.test("a session being recorded is never judged orphaned", async () => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ttt-registry-"));
  process.env.TTT_REGISTRY_DIR = NodePath.join(root, "panes");
  const { orphanedSessions } = await import(registryUrl);
  // A live Tool that keeps rewriting its own ledger entries, as a Tool starting up does once.
  const writer = NodeChild.spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { recordSession } from ${JSON.stringify(registryUrl)};
       let n = 0;
       for (;;) await recordSession("live-" + (n++ % 4));`,
    ],
    { env: { ...process.env }, stdio: "ignore" },
  );
  try {
    let hits = [];
    let sweeps = 0;
    const end = Date.now() + 1500;
    while (Date.now() < end) {
      sweeps++;
      hits.push(...(await orphanedSessions()));
    }
    NodeAssert.ok(sweeps > 100, `only ${sweeps} sweeps ran`);
    NodeAssert.deepEqual(hits, []);
  } finally {
    writer.kill();
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});
