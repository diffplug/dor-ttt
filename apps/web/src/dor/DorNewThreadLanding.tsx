import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { inferProjectTitleFromPath } from "@t3tools/client-runtime/state/projects";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useRouter } from "@tanstack/react-router";
import { msg, T, useMessages, Var } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { reportProjectFailure } from "../hooks/useProjectGroupUpdate";
import { newProjectId } from "../lib/utils";
import { useProjects } from "../state/entities";
import { useEnvironmentConnectedWithConfig } from "../state/environments";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { projectEnvironment } from "../state/projects";
import { useEnvironmentShellHasSnapshot } from "../state/shell";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { startNewThread, type DorNewThread } from "./DorBridge";
import { matchDorFolder, type DorFolder } from "./dorFolder";
import { isDorThread } from "./dorMode";

/** What a `ttt` pane was opened to start, from `dor-tools/ttt/bin/ttt.mjs`'s launch route. */
function readDorLaunch() {
  const search = new URLSearchParams(window.location.search);
  const read = (name: string) => {
    try {
      return JSON.parse(search.get(name) ?? "null") as Record<string, unknown> | null;
    } catch {
      return null;
    }
  };
  const request = read("dornew");
  if (typeof request?.environmentId === "string" && typeof request.projectId === "string") {
    return { kind: "new" as const, request: request as unknown as DorNewThread };
  }
  const folder = read("dorfolder");
  if (typeof folder?.cwd === "string") {
    return { kind: "folder" as const, folder: folder as unknown as DorFolder };
  }
  return null;
}

export function hasDorNewThreadParam(): boolean {
  return isDorThread && readDorLaunch() !== null;
}

/** The home page of a `ttt` pane opened for a new thread: in a project, or for a folder. */
export function DorNewThreadLanding() {
  const launch = readDorLaunch();
  if (launch?.kind === "new") return <StartDraft request={launch.request} unarchive={null} />;
  if (launch?.kind === "folder") return <DorFolderLanding folder={launch.folder} />;
  return null;
}

function StartDraft(props: {
  readonly request: DorNewThread;
  readonly unarchive: ScopedProjectRef | null;
}) {
  const router = useRouter();
  const m = useMessages();
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    label: "project unarchive",
  });
  const started = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the draft this pane was opened for, once
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const { request, unarchive } = props;
    if (unarchive) {
      void updateProject({
        environmentId: unarchive.environmentId,
        input: { projectId: unarchive.projectId, archived: false },
      }).then((result) => reportProjectFailure(m(msg("Failed to unarchive project")), result, m));
    }
    void startNewThread(router, request).catch((error: unknown) => {
      console.error("Could not start the new thread.", error);
    });
  }, [m, props, router, updateProject]);
  return null;
}

/** Starts a draft in the project holding the folder, or offers to add the folder's checkout. */
function DorFolderLanding({ folder }: { readonly folder: DorFolder }) {
  const router = useRouter();
  const m = useMessages();
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const connected = useEnvironmentConnectedWithConfig(environmentId);
  const hasSnapshot = useEnvironmentShellHasSnapshot(environmentId);
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  if (!connected || !hasSnapshot || environmentId === null) return null;
  const match = matchDorFolder(folder, projects);
  if (match.kind === "project") {
    const { project, worktree } = match;
    const request = {
      environmentId: project.environmentId,
      projectId: project.id,
      ...(worktree
        ? { worktreePath: worktree.path, branch: worktree.branch, envMode: "worktree" as const }
        : {}),
    };
    const archived = project.archivedAt != null;
    const unarchive = archived
      ? { environmentId: project.environmentId, projectId: project.id }
      : null;
    return <StartDraft request={request} unarchive={unarchive} />;
  }
  const root = match.suggestedRoot;
  const title = inferProjectTitleFromPath(root);

  // As useOpenLocalWorkspace adds a folder. On success the project reaches useProjects(), and the
  // match above starts the draft.
  const add = async () => {
    setAdding(true);
    setAddError(null);
    const result = await createProject({
      environmentId,
      input: {
        projectId: newProjectId(),
        title,
        workspaceRoot: root,
        createWorkspaceRootIfMissing: false,
        defaultModelSelection: null,
      },
    });
    if (result._tag === "Failure") {
      setAdding(false);
      setAddError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? null);
    }
  };

  return (
    <SidebarInset role="main" className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>
            <T>
              <Var>{title}</Var> is not a project yet
            </T>
          </EmptyTitle>
          <EmptyDescription>
            <T>
              Add{" "}
              <code>
                <Var>{root}</Var>
              </code>{" "}
              to T3 Code to start a thread there.
            </T>
          </EmptyDescription>
          {addError ? <EmptyDescription>{addError}</EmptyDescription> : null}
          <div className="mt-5 flex justify-center gap-2">
            <Button size="sm" disabled={adding} onClick={() => void add()}>
              <T>Add project</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void router.navigate({ to: "/", replace: true })}
            >
              <T>Pick another project</T>
            </Button>
          </div>
        </EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}
