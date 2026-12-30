import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import { describeFolder } from "../lib/folder.mjs";

function git(cwd, ...args) {
  NodeChildProcess.execFileSync("git", ["-C", cwd, ...args], { stdio: "ignore" });
}

NodeTest.test(
  "a folder is described by its checkout, and a linked worktree by its main one",
  async () => {
    const root = await NodeFSP.realpath(
      await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ttt-folder-")),
    );
    const main = NodePath.join(root, "repo");
    const linked = NodePath.join(root, "repo.feature");
    await NodeFSP.mkdir(NodePath.join(main, "src"), { recursive: true });
    git(main, "init", "-q");
    git(
      main,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "a",
    );
    git(main, "worktree", "add", "-q", "-b", "feature", linked);
    await NodeFSP.mkdir(NodePath.join(linked, "src"));

    NodeAssert.deepEqual(await describeFolder(NodePath.join(main, "src")), {
      cwd: NodePath.join(main, "src"),
      gitRoot: main,
      mainRoot: null,
      branch: null,
    });
    NodeAssert.deepEqual(await describeFolder(NodePath.join(linked, "src")), {
      cwd: NodePath.join(linked, "src"),
      gitRoot: linked,
      mainRoot: main,
      branch: "feature",
    });
    NodeAssert.deepEqual(await describeFolder(root), {
      cwd: root,
      gitRoot: null,
      mainRoot: null,
      branch: null,
    });
  },
);
