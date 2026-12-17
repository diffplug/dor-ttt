import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";

import { planOpen } from "../lib/placement.mjs";

const workspaces = [
  { id: "workspace:1", sidebar: true, active: false, shown: true },
  { id: "workspace:2", sidebar: false, active: true, shown: true },
  { id: "workspace:3", sidebar: false, active: false, shown: false },
];

function listing(surfaces) {
  return { workspaces, surfaces };
}

const thread = (overrides = {}) => ({
  kind: "thread",
  environmentId: "env",
  threadId: "t1",
  title: "Fix it",
  cwd: "/repo/.t3/worktrees/fix",
  projectRoot: "/repo",
  ...overrides,
});

NodeTest.test(
  "reveals a thread already open in another workspace instead of opening it again",
  () => {
    const plan = planOpen({
      listing: listing([
        { id: "surface:9", workspace_id: "workspace:3", view: "paned" },
        { id: "surface:4", workspace_id: "workspace:2", cwd: "/repo/.t3/worktrees/fix" },
      ]),
      panes: [{ surfaceId: "surface:9", environmentId: "env", threadId: "t1", updatedAt: 1 }],
      request: thread(),
    });
    NodeAssert.equal(plan.action, "reveal");
    NodeAssert.equal(plan.surfaceId, "surface:9");
    NodeAssert.equal(plan.workspaceId, "workspace:3");
    NodeAssert.equal(plan.switchWorkspace, true);
  },
);

NodeTest.test("restores a minimized pane that shows the thread", () => {
  const plan = planOpen({
    listing: listing([{ id: "surface:9", workspace_id: "workspace:2", view: "minimized" }]),
    panes: [{ surfaceId: "surface:9", environmentId: "env", threadId: "t1" }],
    request: thread(),
  });
  NodeAssert.equal(plan.action, "reveal");
  NodeAssert.equal(plan.minimized, true);
  NodeAssert.equal(plan.switchWorkspace, false);
});

NodeTest.test("goes to the workspace whose terminals work in the thread's worktree", () => {
  const plan = planOpen({
    listing: listing([
      { id: "surface:4", workspace_id: "workspace:2", cwd: "/repo" },
      { id: "surface:5", workspace_id: "workspace:3", cwd: "/repo/.t3/worktrees/fix/src" },
    ]),
    panes: [],
    request: thread(),
  });
  NodeAssert.deepEqual(plan, {
    action: "create",
    workspaceId: "workspace:3",
    switchWorkspace: true,
  });
});

NodeTest.test("prefers the active workspace when it fits as well as another", () => {
  const plan = planOpen({
    listing: listing([
      { id: "surface:4", workspace_id: "workspace:2", cwd: "/repo" },
      { id: "surface:5", workspace_id: "workspace:3", cwd: "/repo/docs" },
    ]),
    panes: [],
    request: thread({ cwd: "/repo" }),
  });
  NodeAssert.equal(plan.workspaceId, "workspace:2");
  NodeAssert.equal(plan.switchWorkspace, false);
});

NodeTest.test("falls back to the active workspace, never the sidebar", () => {
  const plan = planOpen({
    listing: listing([{ id: "surface:1", workspace_id: "workspace:1", cwd: "/repo" }]),
    panes: [],
    request: thread(),
  });
  NodeAssert.deepEqual(plan, {
    action: "create",
    workspaceId: "workspace:2",
    switchWorkspace: false,
  });
});

NodeTest.test("a path does not match folders: other pages go to the active workspace", () => {
  const plan = planOpen({
    listing: listing([{ id: "surface:5", workspace_id: "workspace:3", cwd: "/repo" }]),
    panes: [],
    request: { kind: "path", path: "/settings" },
  });
  NodeAssert.equal(plan.workspaceId, "workspace:2");
});

NodeTest.test("steers the most recently used thread pane in the chosen workspace", () => {
  const plan = planOpen({
    listing: listing([
      { id: "surface:7", workspace_id: "workspace:2", view: "paned" },
      { id: "surface:8", workspace_id: "workspace:2", view: "paned" },
    ]),
    panes: [
      { surfaceId: "surface:7", environmentId: "env", threadId: "old", updatedAt: 5 },
      { surfaceId: "surface:8", environmentId: "env", threadId: "older", updatedAt: 2 },
    ],
    request: thread({ cwd: null, projectRoot: null }),
  });
  NodeAssert.equal(plan.action, "steer");
  NodeAssert.equal(plan.surfaceId, "surface:7");
});

NodeTest.test("ignores registry entries for surfaces Dormouse no longer lists", () => {
  const plan = planOpen({
    listing: listing([]),
    panes: [{ surfaceId: "surface:9", environmentId: "env", threadId: "t1" }],
    request: thread(),
  });
  NodeAssert.equal(plan.action, "create");
});
