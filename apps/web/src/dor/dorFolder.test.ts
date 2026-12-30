import { describe, expect, it } from "vite-plus/test";

import { matchDorFolder, parseDorFolder, type DorFolder } from "./dorFolder";

const repo = { id: "repo", workspaceRoot: "/code/repo" };
const web = { id: "web", workspaceRoot: "/code/repo/apps/web" };
const folder = (cwd: string, more: Partial<DorFolder> = {}): DorFolder => ({
  cwd,
  gitRoot: null,
  mainRoot: null,
  branch: null,
  ...more,
});

describe("matchDorFolder", () => {
  it("picks the deepest project holding the folder", () => {
    expect(matchDorFolder(folder("/code/repo/apps/web/src"), [repo, web])).toEqual({
      kind: "project",
      project: web,
      worktree: null,
    });
    expect(matchDorFolder(folder("/code/repo/apps/api"), [repo, web])).toMatchObject({
      project: repo,
    });
    expect(matchDorFolder(folder("/code/repository"), [repo])).toMatchObject({ kind: "none" });
  });

  it("runs a linked worktree's thread in that worktree, under its main checkout's project", () => {
    const linked = folder("/code/repo.feature/src", {
      gitRoot: "/code/repo.feature",
      mainRoot: "/code/repo/",
      branch: "feature",
    });
    expect(matchDorFolder(linked, [repo])).toEqual({
      kind: "project",
      project: repo,
      worktree: { path: "/code/repo.feature", branch: "feature" },
    });
    expect(matchDorFolder(linked, [])).toEqual({ kind: "none", suggestedRoot: "/code/repo/" });
  });

  it("offers the checkout, not the subfolder, when no project holds it", () => {
    expect(matchDorFolder(folder("/x/y", { gitRoot: "/x" }), [])).toEqual({
      kind: "none",
      suggestedRoot: "/x",
    });
    expect(matchDorFolder(folder("/x/y"), [])).toEqual({ kind: "none", suggestedRoot: "/x/y" });
  });
});

describe("parseDorFolder", () => {
  it("needs a cwd", () => {
    expect(parseDorFolder('{"gitRoot":"/x"}')).toBeNull();
    expect(parseDorFolder("not json")).toBeNull();
    expect(parseDorFolder('{"cwd":"/x","branch":3}')).toEqual(folder("/x"));
  });
});
