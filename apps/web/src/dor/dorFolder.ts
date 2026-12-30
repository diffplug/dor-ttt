import { findProjectByPath } from "@t3tools/client-runtime/state/projects";
import { isSameOrInsideProjectPath } from "@t3tools/shared/path";

/** The folder a `ttt` pane was started for, as `dor-tools/ttt/lib/folder.mjs` describes it. */
export interface DorFolder {
  readonly cwd: string;
  readonly gitRoot: string | null;
  readonly mainRoot: string | null;
  readonly branch: string | null;
}

/**
 * A linked worktree belongs to the project at its main checkout and runs in the worktree. Any
 * other folder belongs to the deepest project holding it. With none, the checkout is offered.
 */
export function matchDorFolder<P extends { readonly workspaceRoot: string }>(
  folder: DorFolder,
  projects: ReadonlyArray<P>,
) {
  const { mainRoot, gitRoot } = folder;
  if (mainRoot !== null && gitRoot !== null) {
    const project = findProjectByPath(projects, mainRoot);
    if (project) {
      const worktree = { path: gitRoot, branch: folder.branch };
      return { kind: "project" as const, project, worktree };
    }
  }
  const holding = projects
    .filter((candidate) => isSameOrInsideProjectPath(candidate.workspaceRoot, folder.cwd))
    .toSorted((a, b) => b.workspaceRoot.length - a.workspaceRoot.length)[0];
  if (holding) return { kind: "project" as const, project: holding, worktree: null };
  return { kind: "none" as const, suggestedRoot: mainRoot ?? gitRoot ?? folder.cwd };
}
