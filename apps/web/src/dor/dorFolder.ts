import { isSameOrInsideProjectPath } from "@t3tools/shared/path";

/** The folder a `ttt` pane was started for, as `dor-tools/ttt/lib/folder.mjs` describes it. */
export interface DorFolder {
  readonly cwd: string;
  readonly gitRoot: string | null;
  readonly mainRoot: string | null;
  readonly branch: string | null;
}

export type DorFolderMatch<P> =
  | {
      readonly kind: "project";
      readonly project: P;
      readonly worktree: { readonly path: string; readonly branch: string | null } | null;
    }
  | { readonly kind: "none"; readonly suggestedRoot: string };

export function parseDorFolder(raw: string | null): DorFolder | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DorFolder>;
    if (typeof parsed.cwd !== "string") return null;
    const text = (value: unknown) => (typeof value === "string" ? value : null);
    return {
      cwd: parsed.cwd,
      gitRoot: text(parsed.gitRoot),
      mainRoot: text(parsed.mainRoot),
      branch: text(parsed.branch),
    };
  } catch {
    return null;
  }
}

const samePath = (a: string, b: string) =>
  isSameOrInsideProjectPath(a, b) && isSameOrInsideProjectPath(b, a);

/**
 * A linked worktree belongs to the project at its main checkout and runs in the worktree. Any
 * other folder belongs to the deepest project holding it. With none, the checkout is offered.
 */
export function matchDorFolder<P extends { readonly workspaceRoot: string }>(
  folder: DorFolder,
  projects: ReadonlyArray<P>,
): DorFolderMatch<P> {
  const { mainRoot, gitRoot } = folder;
  if (mainRoot !== null && gitRoot !== null) {
    const project = projects.find((candidate) => samePath(candidate.workspaceRoot, mainRoot));
    if (project) {
      return { kind: "project", project, worktree: { path: gitRoot, branch: folder.branch } };
    }
  }
  const holding = projects
    .filter((candidate) => isSameOrInsideProjectPath(candidate.workspaceRoot, folder.cwd))
    .toSorted((a, b) => b.workspaceRoot.length - a.workspaceRoot.length)[0];
  if (holding) return { kind: "project", project: holding, worktree: null };
  return { kind: "none", suggestedRoot: mainRoot ?? gitRoot ?? folder.cwd };
}
