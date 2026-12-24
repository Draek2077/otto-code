import { useCallback, useEffect, useMemo, useState } from "react";

import { usePaseo, type PluginScreenProps } from "@getpaseo/plugin/client";
import { KanbanPage, KanbanStatus, type KanbanScope } from "@getpaseo/plugin/client/otto-kanban";
import { BoardPanel } from "./board-panel.js";
import {
  projectHint,
  resolveProjectSelection,
  type ProjectChoice,
  type ProjectSelection,
} from "./project-selection.js";
import { useRead, type ReadState } from "./use-read.js";
import type { BoardActionDrafts } from "./action-drafts.js";

export interface KanbanScreenProps extends PluginScreenProps {
  actionDrafts: BoardActionDrafts;
  onProjectSelection(selection: ProjectSelection): void;
}

interface ProjectDirectory {
  projects: ProjectChoice[];
}

function knownProjects(state: ReadState<ProjectDirectory>): ProjectChoice[] {
  return state.status === "ready" ? state.value.projects : (state.previous?.projects ?? []);
}

function useProjectDirectory(hostId: string) {
  const paseo = usePaseo();
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const load = useCallback(() => paseo.projects.list(), [paseo]);
  const state = useRead({
    key: `${hostId}/${attempt}`,
    scope: hostId,
    enabled: true,
    load,
    errorMessage: "Projects could not be loaded from the selected host.",
  });
  useEffect(() => paseo.projects.subscribe(retry), [paseo, retry]);
  return { state, retry };
}

function useWorkspaceHint(props: KanbanScreenProps) {
  const paseo = usePaseo();
  const hint = projectHint(props.params);
  const workspaceId = props.params.projectHostId === props.host.id ? props.params.workspaceId : "";
  const load = useCallback(async () => {
    const workspace = await paseo.workspaces.ref(workspaceId ?? "").refresh();
    // Standalone workspaces have no board owner. Leave project selection to the user.
    return projectHint({ projectHostId: props.host.id, projectId: workspace?.projectId });
  }, [paseo, props.host.id, workspaceId]);
  const state = useRead({
    key: `${props.host.id}/${workspaceId ?? ""}`,
    enabled: Boolean(workspaceId) && !hint,
    load,
    errorMessage: "The workspace context could not be read. Choose a project below.",
  });
  return {
    hint: hint ?? (state.status === "ready" ? state.value : null),
    error: state.status === "error" ? state.message : "",
  };
}

export function ProjectScreen(props: KanbanScreenProps) {
  const { host, onProjectSelection } = props;
  const directory = useProjectDirectory(props.host.id);
  const workspace = useWorkspaceHint(props);
  const [explicit, setExplicit] = useState<ProjectSelection | null>(null);
  const projects = knownProjects(directory.state);
  const selectedId = resolveProjectSelection({
    hostId: props.host.id,
    projects,
    explicit,
    hint: workspace.hint,
  });
  const selected = projects.find((project) => project.projectId === selectedId);
  const select = useCallback(
    (projectId: string) => {
      const selection = { hostId: host.id, projectId };
      setExplicit(selection);
      onProjectSelection(selection);
    },
    [host.id, onProjectSelection],
  );
  const scope = useMemo<KanbanScope>(
    () => ({
      projects,
      projectId: selectedId,
      onSelectProject: select,
      error: directory.state.status === "error" ? directory.state.message : workspace.error,
      retry: directory.state.status === "error" ? directory.retry : undefined,
    }),
    [projects, selectedId, select, directory.state, directory.retry, workspace.error],
  );
  if (!projects.length && directory.state.status === "loading") return <KanbanStatus />;
  if (!projects.length && scope.error)
    return <KanbanStatus error={scope.error} retry={scope.retry} />;
  if (!selected) return <KanbanPage compact={props.layout.compact} scope={scope} />;
  return (
    <BoardPanel
      key={JSON.stringify([props.host.id, selected.projectId])}
      scope={scope}
      project={selected}
      host={props.host}
      layout={props.layout}
      navigation={props.navigation}
      actionDrafts={props.actionDrafts}
      active={props.active === true}
    />
  );
}
