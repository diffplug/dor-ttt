import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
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
import { useProjects, waitForProject } from "../state/entities";
import { useEnvironmentConnectedWithConfig } from "../state/environments";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { projectEnvironment } from "../state/projects";
import { useEnvironmentShellHasSnapshot } from "../state/shell";
import { useAtomCommand } from "../state/use-atom-command";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { matchDorFolder, type DorFolder } from "./dorFolder";
import { startNewThread } from "./DorBridge";

/** Starts a thread in the project holding a `ttt` pane's folder, or offers to add one. */
export function DorFolderLanding({ folder }: { readonly folder: DorFolder }) {
  const router = useRouter();
  const m = useMessages();
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const connected = useEnvironmentConnectedWithConfig(environmentId);
  const hasSnapshot = useEnvironmentShellHasSnapshot(environmentId);
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const match = connected && hasSnapshot ? matchDorFolder(folder, projects) : null;
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    label: "project unarchive",
  });
  const started = useRef(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const project = match?.kind === "project" ? match.project : null;
  const worktree = match?.kind === "project" ? match.worktree : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the draft once the folder's project has loaded, which can follow an add
  useEffect(() => {
    if (project === null || started.current) return;
    started.current = true;
    if (project.archivedAt != null) {
      void updateProject({
        environmentId: project.environmentId,
        input: { projectId: project.id, archived: false },
      }).then((result) => reportProjectFailure(m(msg("Failed to unarchive project")), result, m));
    }
    void startNewThread(router, {
      environmentId: project.environmentId,
      projectId: project.id,
      ...(worktree
        ? { worktreePath: worktree.path, branch: worktree.branch, envMode: "worktree" as const }
        : {}),
    }).catch((error: unknown) => {
      console.error("Could not start the new thread.", error);
    });
  }, [m, project, router, updateProject, worktree]);

  if (match?.kind !== "none" || environmentId === null) return null;
  const root = match.suggestedRoot;

  const add = async () => {
    setAdding(true);
    setAddError(null);
    const projectId = newProjectId();
    const result = await createProject({
      environmentId,
      input: {
        projectId,
        title: inferProjectTitleFromPath(root),
        workspaceRoot: root,
        createWorkspaceRootIfMissing: false,
        defaultModelSelection: null,
      },
    });
    if (result._tag === "Failure") {
      setAdding(false);
      setAddError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? null);
      return;
    }
    await waitForProject({ environmentId, projectId });
  };

  return (
    <SidebarInset role="main" className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>
            <T>
              <Var>{inferProjectTitleFromPath(root)}</Var> is not a project yet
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
