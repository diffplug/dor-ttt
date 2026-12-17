// Where the sidebar shows a thread (the rules are in ../README.md). Pure: it reads
// `dor list --all --json` and the registry and returns a plan, which open.mjs carries out.

function isInside(path, root) {
  if (typeof path !== "string" || typeof root !== "string" || !root) return false;
  const trimmed = root.replace(/\/+$/, "");
  return path === trimmed || path.startsWith(`${trimmed}/`);
}

function folderScore(rows, request) {
  let score = 0;
  for (const row of rows) {
    if (!row.cwd) continue;
    if (request.cwd && isInside(row.cwd, request.cwd)) score = Math.max(score, 2);
    else if (request.projectRoot && isInside(row.cwd, request.projectRoot))
      score = Math.max(score, 1);
  }
  return score;
}

/**
 * @param {object} input
 * @param {object} input.listing `dor list --all --json`
 * @param {Array<object>} input.panes live registry entries for thread panes
 * @param {object} input.request what the sidebar asked for (see DorOpenRequest)
 */
export function planOpen({ listing, panes, request }) {
  const workspaces = listing.workspaces ?? [];
  const rows = listing.surfaces ?? [];
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const candidates = workspaces.filter((workspace) => !workspace.sidebar);
  if (candidates.length === 0)
    return { action: "none", reason: "no workspace besides the sidebar" };
  const active =
    candidates.find((workspace) => workspace.active) ??
    candidates.find((workspace) => workspace.shown) ??
    candidates[0];

  const openPanes = panes
    .map((pane) => ({ pane, row: rowById.get(pane.surfaceId) }))
    .filter(({ row }) => row && candidates.some((workspace) => workspace.id === row.workspace_id));

  if (request.kind === "thread") {
    const showing = openPanes.filter(
      ({ pane }) =>
        pane.environmentId === request.environmentId && pane.threadId === request.threadId,
    );
    if (showing.length > 0) {
      const chosen =
        showing.find(({ row }) => row.workspace_id === active.id) ??
        showing.toSorted((a, b) => (b.pane.updatedAt ?? 0) - (a.pane.updatedAt ?? 0))[0];
      return {
        action: "reveal",
        workspaceId: chosen.row.workspace_id,
        surfaceId: chosen.pane.surfaceId,
        minimized: chosen.row.view === "minimized",
        switchWorkspace: chosen.row.workspace_id !== active.id,
      };
    }
  }

  let target = active;
  if (request.kind !== "path" && (request.cwd || request.projectRoot)) {
    let best = { score: 0, workspace: null };
    for (const workspace of candidates) {
      const score = folderScore(
        rows.filter((row) => row.workspace_id === workspace.id),
        request,
      );
      const better =
        score > best.score || (score === best.score && score > 0 && workspace.id === active.id);
      if (better) best = { score, workspace };
    }
    if (best.workspace) target = best.workspace;
  }

  const reusable = openPanes
    .filter(({ row }) => row.workspace_id === target.id)
    .toSorted((a, b) => (b.pane.updatedAt ?? 0) - (a.pane.updatedAt ?? 0))[0];
  const switchWorkspace = target.id !== active.id;
  if (reusable) {
    return {
      action: "steer",
      workspaceId: target.id,
      surfaceId: reusable.pane.surfaceId,
      pane: reusable.pane,
      minimized: reusable.row.view === "minimized",
      switchWorkspace,
    };
  }
  return { action: "create", workspaceId: target.id, switchWorkspace };
}
