import { useMemo, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import { z } from "zod";
import {
  usePaseo,
  type PluginScreenProps,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import {
  ViewIdentity,
  ViewSelection,
  ViewReference,
  type ViewScope,
} from "@getpaseo/plugin/otto/architectural-views";
import { useFetchQuery } from "@/data/query";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppVisible } from "@/hooks/use-app-visible";
import { Alert } from "@/components/ui/alert";
import { ViewLibrary, LibraryMessage } from "./library";
import { viewNavigationIntents } from "./navigation";
import { styles } from "./styles";
import { FeatureScopeSelect, featureBrowserStyles } from "../ui/feature-browser";
const destinationSchema = z.object({
  identity: ViewIdentity.optional(),
  selection: ViewSelection.optional(),
  reference: ViewReference.optional(),
});
function parseDestination(raw: string | undefined) {
  if (!raw) return undefined;
  if (raw.length > 8000) return null;
  try {
    const result = destinationSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
function useViewWorkspaceOptions(
  hostId: string,
  active: boolean,
  projectId?: string,
  workspaceId?: string,
) {
  const paseo = usePaseo();
  const query = useFetchQuery({
    dataShape: "list",
    staleTimeMs: 2000,
    queryKey: ["ottoViews", hostId, "workspaces"],
    enabled: active,
    retry: false,
    queryFn: async () => (await paseo.workspaces.list()).entries,
  });
  const ownerProjectId =
    projectId || query.data?.find((entry) => entry.id === workspaceId)?.projectId;
  return useMemo(
    () => [
      { value: "", label: "Choose an authoring workspace" },
      ...(query.data ?? [])
        .filter((entry) => ownerProjectId && entry.projectId === ownerProjectId)
        .map((entry) => ({ value: entry.id, label: entry.name })),
    ],
    [query.data, ownerProjectId],
  );
}
export function ArchitecturalViewsScreen(props: PluginScreenProps) {
  const visible = useAppVisible(),
    retained = useRetainedPanelActive(),
    active = visible && retained && props.active === true;
  const paseo = usePaseo();
  const [projectId, setProjectId] = useState(
    props.params.projectHostId === props.host.id ? (props.params.projectId ?? "") : "",
  );
  const projects = useFetchQuery({
    dataShape: "value",
    staleTimeMs: 2000,
    queryKey: ["ottoViews", props.host.id, "projects"],
    enabled: active,
    retry: false,
    queryFn: () => paseo.projects.list(),
  });
  const choices = useMemo(
    () => [
      { value: "", label: "Choose a project" },
      ...(projects.data?.projects ?? []).map((entry) => ({
        value: entry.projectId,
        label: entry.projectDisplayName,
      })),
    ],
    [projects.data],
  );
  const scope = useMemo<ViewScope>(
    () => ({ hostId: props.host.id, target: { kind: "project", id: projectId } }),
    [props.host.id, projectId],
  );
  const workspaces = useViewWorkspaceOptions(props.host.id, active, projectId);
  const destination = useMemo(
    () =>
      props.params.projectHostId === props.host.id && props.params.projectId === projectId
        ? parseDestination(props.params.target)
        : undefined,
    [
      props.params.projectHostId,
      props.host.id,
      props.params.projectId,
      props.params.target,
      projectId,
    ],
  );
  const projectPicker = (
    <>
      <FeatureScopeSelect
        label="Project"
        value={projectId}
        options={choices}
        onChange={setProjectId}
      />
      {projects.error ? <Alert variant="error" description={projects.error.message} /> : null}
    </>
  );
  if (projectId && destination !== null)
    return (
      <ViewLibrary
        key={`${props.host.id}/${projectId}`}
        scope={scope}
        active={active}
        workspaceId=""
        workspaces={workspaces}
        destination={destination}
        leading={projectPicker}
      />
    );
  return (
    <View style={styles.page}>
      <View style={featureBrowserStyles.toolbar}>{projectPicker}</View>
      {destination === null ? (
        <View style={styles.content}>
          <Alert
            variant="error"
            description="This View link is invalid. Choose the owning project and open its library."
          />
        </View>
      ) : (
        <LibraryMessage
          title="Choose a project"
          hint="Explore its diagrams or create a View from project Knowledge."
        />
      )}
    </View>
  );
}
export function ArchitecturalViewsWorkspace(props: PluginWorkspacePanelProps) {
  const visible = useAppVisible(),
    retained = useRetainedPanelActive(),
    active = visible && retained;
  // Subscribe to the destination itself. A separate lookup keyed by the same host and
  // workspace can be memoized by React Compiler while this tab stays mounted.
  const destination = useSyncExternalStore(viewNavigationIntents.subscribe, () =>
    viewNavigationIntents.get(props.host.id, props.workspaceId),
  );
  const scope = useMemo<ViewScope>(
    () => ({ hostId: props.host.id, target: { kind: "workspace", id: props.workspaceId } }),
    [props.host.id, props.workspaceId],
  );
  const workspaces = useViewWorkspaceOptions(props.host.id, active, undefined, props.workspaceId);
  return (
    <ViewLibrary
      key={`${props.host.id}/${props.workspaceId}`}
      scope={scope}
      active={active}
      workspaceId={props.workspaceId}
      workspaces={workspaces}
      destination={destination}
    />
  );
}
