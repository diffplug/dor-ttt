import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { useLocation, useRouter, type AnyRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import {
  composerDraftHasUserContent,
  DraftId,
  useComposerDraftStore,
  useComposerThreadDraft,
  type DraftThreadEnvMode,
} from "../composerDraftStore";
import { createNewThreadHandler } from "../hooks/useHandleNewThread";
import {
  readProject,
  readThreadShell,
  useQuietThreadShell,
  waitForProject,
} from "../state/entities";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { dorControlUrl, isDorSidebar, isDorThread } from "./dorMode";

/** What the sidebar asks its Tool's server to show, in a `ttt` pane. */
export type DorOpenRequest =
  | {
      readonly kind: "thread";
      readonly environmentId: string;
      readonly threadId: string;
      readonly title: string | null;
      readonly cwd: string | null;
      readonly projectRoot: string | null;
    }
  | {
      readonly kind: "new";
      readonly environmentId: string;
      readonly projectId: string;
      readonly worktreePath: string | null;
      readonly branch: string | null;
      readonly envMode: DraftThreadEnvMode | null;
      readonly cwd: string | null;
      readonly projectRoot: string | null;
    }
  | { readonly kind: "path"; readonly path: string };

function postControl(path: string, body: unknown): Promise<Response> {
  return fetch(dorControlUrl(path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

interface RouteLocation {
  readonly pathname: string;
  readonly search: string;
}

function routeParams(router: AnyRouter, location: RouteLocation) {
  const { routeParams: params } = router.getMatchedRoutes(location.pathname);
  return params as Partial<Record<"environmentId" | "threadId" | "draftId", string>>;
}

function projectRoot(environmentId: string, projectId: string): string | null {
  return (
    readProject(scopeProjectRef(environmentId as EnvironmentId, projectId as ProjectId))
      ?.workspaceRoot ?? null
  );
}

function sidebarOpenRequest(router: AnyRouter, location: RouteLocation): DorOpenRequest | null {
  if (location.pathname === "/" || location.pathname === "") return null;
  const target = resolveThreadRouteTarget(routeParams(router, location));
  if (target?.kind === "server") {
    const shell = readThreadShell(target.threadRef);
    const root = shell ? projectRoot(shell.environmentId, shell.projectId) : null;
    return {
      kind: "thread",
      environmentId: target.threadRef.environmentId,
      threadId: target.threadRef.threadId,
      title: shell?.title ?? null,
      cwd: shell?.worktreePath ?? root,
      projectRoot: root,
    };
  }
  if (target?.kind === "draft") {
    const draft = useComposerDraftStore.getState().getDraftSession(target.draftId);
    if (draft) {
      const root = projectRoot(draft.environmentId, draft.projectId);
      return {
        kind: "new",
        environmentId: draft.environmentId,
        projectId: draft.projectId,
        worktreePath: draft.worktreePath,
        branch: draft.branch,
        envMode: draft.envMode,
        cwd: draft.worktreePath ?? root,
        projectRoot: root,
      };
    }
  }
  return { kind: "path", path: `${location.pathname}${location.search}` };
}

/** Keeps the sidebar on its list: every navigation is sent to a `ttt` pane instead. */
function DorSidebarBridge() {
  const router = useRouter();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the blocker lives in the router's history, outside React
  useEffect(
    () =>
      router.history.block({
        enableBeforeUnload: false,
        blockerFn: ({ nextLocation }) => {
          const request = sidebarOpenRequest(router, nextLocation);
          if (request === null) return false;
          void postControl("open", request).catch((error: unknown) => {
            console.error("Could not open the thread in Dormouse.", error);
          });
          if (request.kind === "new") {
            const draftId = routeParams(router, nextLocation).draftId;
            // The draft starts again in the pane that shows it; this one would linger in the list.
            if (draftId) useComposerDraftStore.getState().clearDraftThread(DraftId.make(draftId));
          }
          return true;
        },
      }),
    [router],
  );
  return null;
}

export interface DorNewThread {
  readonly environmentId: string;
  readonly projectId: string;
  readonly worktreePath?: string | null;
  readonly branch?: string | null;
  readonly envMode?: DraftThreadEnvMode | null;
}

export async function startNewThread(router: AnyRouter, request: DorNewThread) {
  const projectRef = scopeProjectRef(
    request.environmentId as EnvironmentId,
    request.projectId as ProjectId,
  );
  await waitForProject(projectRef);
  await createNewThreadHandler(router)(projectRef, {
    ...(request.worktreePath !== undefined ? { worktreePath: request.worktreePath } : {}),
    ...(request.branch !== undefined ? { branch: request.branch } : {}),
    ...(request.envMode ? { envMode: request.envMode } : {}),
    replace: true,
  });
}

/** A draft id no draft has, for a page that shows no composer. */
const NO_DRAFT = DraftId.make("dor-no-draft");

/** Reports what this pane shows to its Tool's server, and follows the sidebar's requests. */
function DorThreadBridge() {
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const target = resolveThreadRouteTarget(routeParams(router, { pathname, search: "" }));
  const threadRef = target?.kind === "server" ? target.threadRef : null;
  const shell = useQuietThreadShell(threadRef);
  const title = shell?.title ?? null;
  // A prompt typed but not sent is the pane's unsaved work.
  const draft = useComposerThreadDraft(
    target?.kind === "server" ? target.threadRef : (target?.draftId ?? NO_DRAFT),
  );
  const dirty = target !== null && composerDraftHasUserContent(draft);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the Tool server's event stream
  useEffect(() => {
    const events = new EventSource(dorControlUrl("events"));
    events.addEventListener("navigate", (event) => {
      const { path, newThread } = JSON.parse((event as MessageEvent<string>).data) as {
        path?: string;
        newThread?: DorNewThread;
      };
      if (newThread) {
        void startNewThread(router, newThread).catch((error: unknown) => {
          console.error("Could not start the new thread.", error);
        });
      } else if (path) {
        void router.navigate({ href: path });
      }
    });
    return () => events.close();
  }, [router]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the Tool's server, outside React, what this pane shows
  useEffect(() => {
    void postControl("state", {
      path: pathname,
      environmentId: threadRef?.environmentId ?? null,
      threadId: threadRef?.threadId ?? null,
      title,
      dirty,
    }).catch(() => undefined);
  }, [pathname, threadRef?.environmentId, threadRef?.threadId, title, dirty]);

  return null;
}

export function DorBridge() {
  if (isDorSidebar) return <DorSidebarBridge />;
  if (isDorThread) return <DorThreadBridge />;
  return null;
}
