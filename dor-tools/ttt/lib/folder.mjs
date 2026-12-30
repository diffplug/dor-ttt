// What a pane knows about the folder it was started for, so its page can find the T3 project that
// holds it (apps/web/src/dor/dorFolder.ts).
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

function git(cwd, args) {
  return new Promise((resolve) => {
    NodeChildProcess.execFile("git", ["-C", cwd, ...args], { timeout: 5_000 }, (error, stdout) =>
      resolve(error ? null : String(stdout).trim()),
    );
  });
}

/**
 * `gitRoot` is the checkout holding `cwd`. `mainRoot` is the repository's main checkout when
 * `gitRoot` is a linked worktree of it, and `branch` the branch checked out there.
 */
export async function describeFolder(cwd) {
  const folder = { cwd, gitRoot: null, mainRoot: null, branch: null };
  const lines = await git(cwd, [
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-common-dir",
  ]);
  const [gitRoot, commonDir] = lines?.split("\n") ?? [];
  if (!gitRoot) return folder;
  folder.gitRoot = gitRoot;
  // A bare repository's linked worktrees have no main checkout.
  const mainRoot = NodePath.basename(commonDir) === ".git" ? NodePath.dirname(commonDir) : null;
  if (mainRoot !== gitRoot) {
    folder.mainRoot = mainRoot;
    folder.branch = (await git(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"])) || null;
  }
  return folder;
}
