import {
  ContextSummary,
  ContextReadStatus,
  ContextWriteFeedback,
  ContextControls,
} from "./report-view";
import { ProfileMemoryPane, ProfileMemorySelector } from "../agent-profiles/memory-pane";
import { useHostFeature } from "@/runtime/host-features";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import Files from "lucide-react-native/icons/files";
import { ContextLayout, useContextLayout } from "./layout";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Text, View } from "react-native";
import {
  usePaseo,
  useRpc,
  type PluginWorkspacePanelProps,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import {
  readContextAgents,
  readContextReport,
  type ContextReport,
  readContextPreview,
  type ContextSelection,
} from "@getpaseo/plugin/otto/context-management";
import { useFetchQuery } from "@/data/query";
import { Alert } from "@/components/ui/alert";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppVisible } from "@/hooks/use-app-visible";
import { ContextTree } from "./tree";
import { styles } from "./styles";
import { FeatureEmptyState, FeatureScopeSelect, featureBrowserStyles } from "../ui/feature-browser";
import { ContextEdgeEdit } from "./edge-edit";
import type { ContextSourceSelection } from "./selection";
import { ContextSourceDrafts } from "./source-model";
import { ContextSelectedDetail } from "./source-detail";
import { ContextCompactionGate } from "./compaction";
import { ContextStarterGate } from "./starter";
import { needsContextStarter } from "./starter-model";

const windows = [16384, 32768, 65536, 131072, 200000, 1000000].map((value) => ({
  value: String(value),
  label: value.toLocaleString() + " tokens",
}));
// Keep the reader useful on desktop without drilling into a document on phones.
function initialSource(report: ContextReport | undefined): ContextSourceSelection | null {
  if (!report || needsContextStarter(report)) return null;
  const files = report.nodes.filter(
    (n) => n.costClass !== "referenced" && (!n.category || n.category === "context_files"),
  );
  const project = files.filter((n) => n.scope === "project");
  const [largest] = (project.length ? project : files).sort(
    (a, b) => b.estimatedTokens - a.estimatedTokens,
  );
  return largest ? { nodeId: largest.id, category: null } : null;
}
function useContextCompaction(
  active: boolean,
  writeState: ReturnType<ContextEdgeEdit["getSnapshot"]>,
  selection: ContextSourceSelection | null,
) {
  const [target, setTarget] = useState<string | null>(null);
  const close = useCallback(() => setTarget(null), []);
  const selectedId = selection?.nodeId;
  const compaction = useMemo(
    () => ({
      disabled: !active || writeState.busy || writeState.blocked || !selectedId,
      open() {
        if (selectedId) setTarget(selectedId);
      },
    }),
    [active, selectedId, writeState.busy, writeState.blocked],
  );
  return { compaction, compactionTarget: target, closeCompaction: close };
}
function ContextReportBody({
  hostId,
  workspaceId,
  active,
  profileId,
  profileSelector,
  memory,
}: {
  hostId: string;
  workspaceId: string;
  active: boolean;
  profileId?: string;
  profileSelector?: React.ReactNode;
  memory?: React.ReactNode;
}) {
  const readAgents = useRpc(readContextAgents);
  const readReport = useRpc(readContextReport);
  const readPreview = useRpc(readContextPreview);
  const [agentId, setAgentId] = useState("");
  const [windowTokens, setWindowTokens] = useState("200000");
  const [picked, setSelection] = useState<ContextSourceSelection | null>(null);
  const [notice, setNotice] = useState("");
  // The report refetches when switching profiles. Keep the selected section in the workspace.
  const [treeView, setTreeView] = useState("context");
  const [reviewEpoch, setReviewEpoch] = useState(0);
  const [writeModel, setWriteModel] = useState(() => new ContextEdgeEdit());
  const [sourceDrafts] = useState(() => new ContextSourceDrafts());
  const writeState = useSyncExternalStore(
    writeModel.subscribe,
    writeModel.getSnapshot,
    writeModel.getSnapshot,
  );
  useLayoutEffect(() => (active ? writeModel.activate() : undefined), [active, writeModel]);
  const { compact, measure } = useContextLayout();
  const scope = useMemo<ContextSelection>(
    () => ({
      hostId,
      workspaceId,
      agentId: agentId || null,
      windowTokens: Number(windowTokens),
      ...(!agentId && profileId ? { profileId } : {}),
    }),
    [hostId, workspaceId, agentId, windowTokens, profileId],
  );
  const agents = useFetchQuery({
    dataShape: "list",
    staleTimeMs: 1000,
    queryKey: ["ottoContextAgents", hostId, workspaceId],
    enabled: active,
    retry: false,
    refetchInterval: active ? 10000 : false,
    queryFn: async () => {
      const result = await readAgents({ hostId, workspaceId });
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
  });
  const report = useFetchQuery({
    dataShape: "value",
    staleTimeMs: 1000,
    queryKey: ["ottoContextReport", scope],
    enabled: active,
    retry: false,
    refetchInterval: active ? 10000 : false,
    queryFn: async () => {
      const result = await readReport(scope);
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
  });
  const selection = useMemo(
    () => picked ?? (!compact ? initialSource(report.data) : null),
    [picked, compact, report.data],
  );
  const { compaction, compactionTarget, closeCompaction } = useContextCompaction(
    active,
    writeState,
    selection,
  );
  useEffect(() => {
    if (
      selection?.nodeId &&
      report.data &&
      !report.error &&
      !report.data.nodes.some((node) => node.id === selection.nodeId)
    ) {
      setSelection(null);
      setNotice("The selected source is no longer available. Choose another context source.");
    }
  }, [report.data, report.error, selection]);
  const chooseSource = useCallback((value: typeof selection) => {
    setNotice("");
    setSelection(value);
  }, []);
  const changeView = useCallback(
    (view: "source" | "preview") => {
      if (selection) setSelection({ ...selection, view });
    },
    [selection],
  );
  const options = useMemo(
    () => [
      { value: "", label: "Current Otto instructions (not sent)" },
      ...(agents.data ?? []).map((agent) => ({
        value: agent.id,
        label: `${agent.label} (${agent.provider})`,
      })),
    ],
    [agents.data],
  );
  const preview = useFetchQuery({
    dataShape: "value",
    staleTimeMs: 0,
    queryKey: [
      "ottoContextPreview",
      scope,
      report.data?.revision,
      selection?.nodeId,
      selection?.category,
    ],
    enabled: active && Boolean(selection) && Boolean(report.data) && !report.error,
    retry: false,
    queryFn: async () => {
      if (!selection || !report.data) throw new Error("Select a context source first.");
      const result = await readPreview({
        ...scope,
        nodeId: selection.nodeId,
        category: selection.category,
        revision: report.data.revision,
      });
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
  });
  const { refetch: refetchReport } = report;
  const refresh = useCallback(async () => {
    const result = await refetchReport();
    if (result.isSuccess) {
      setWriteModel(new ContextEdgeEdit());
      setReviewEpoch((value) => value + 1);
    }
  }, [refetchReport]);
  const changed = useCallback(() => {
    void refetchReport();
  }, [refetchReport]);
  const chooseAgent = useCallback((value: string) => {
    setSelection(null);
    setAgentId(value);
  }, []);
  const chooseWindow = useCallback((value: string) => {
    setSelection(null);
    setWindowTokens(value);
  }, []);
  const back = useCallback(() => setSelection(null), []);
  if (report.isLoading && !report.data)
    return (
      <View style={styles.loading} testID="context-report-frame" onLayout={measure}>
        <LoadingSpinner color={styles.fill.backgroundColor} accessibilityLabel="Loading context" />
        <Text style={styles.caption}>Loading context...</Text>
      </View>
    );
  const readyReport = report.status === "success" ? report.data : undefined;
  const overview = {
    header: (
      <ContextControls
        active={active}
        agentId={agentId}
        windowTokens={windowTokens}
        options={options}
        profileSelector={profileSelector}
        windows={windows}
        chooseAgent={chooseAgent}
        chooseWindow={chooseWindow}
        refresh={refresh}
        fetching={report.isFetching}
        busy={writeState.busy}
      />
    ),
    summary: (
      <>
        <ContextReadStatus
          notice={notice}
          agentError={agents.error}
          error={report.error}
          loading={report.isLoading}
        />
        {readyReport ? (
          <ContextSummary
            report={readyReport}
            selection={selection}
            onSelect={chooseSource}
            disabled={writeState.busy}
          />
        ) : null}
      </>
    ),
  };
  const tree = readyReport ? (
    <ContextTree
      key={reviewEpoch}
      view={memory || treeView !== "memory" ? treeView : "context"}
      onViewChange={setTreeView}
      compaction={compact ? undefined : compaction}
      selectedId={selection?.nodeId}
      memory={memory}
      report={readyReport}
      scope={scope}
      active={active}
      onSelect={chooseSource}
      onChanged={changed}
      writeModel={writeModel}
      writeState={writeState}
    />
  ) : null;
  const detail = readyReport ? (
    <ContextStarterGate
      selected={selection !== null}
      ready
      report={readyReport}
      scope={scope}
      active={active}
      writeModel={writeModel}
      writeState={writeState}
      onChanged={changed}
    >
      <ContextSelectedDetail
        onViewChange={changeView}
        compaction={compaction}
        refresh={refresh}
        refreshing={report.isFetching || writeState.busy}
        compact={compact}
        selection={selection}
        onBack={back}
        preview={preview.data}
        error={preview.error}
        fetching={preview.isFetching}
        scope={scope}
        drafts={sourceDrafts}
        active={active}
        writeModel={writeModel}
        writeState={writeState}
        onChanged={changed}
      />
    </ContextStarterGate>
  ) : null;
  const panes = { ...overview, tree, detail };
  const layout = (
    <ContextLayout
      compact={compact}
      {...panes}
      drillDown={Boolean(selection)}
      showStarter={needsContextStarter(readyReport)}
    />
  );
  return (
    <View style={styles.page} onLayout={measure} testID="context-report-frame">
      <ContextWriteFeedback state={writeState} />
      <ContextCompactionGate
        scope={scope}
        selectedId={compactionTarget}
        report={report.data}
        active={active}
        writeModel={writeModel}
        writeState={writeState}
        onClose={closeCompaction}
        onChanged={changed}
        onReviewed={refresh}
      >
        {layout}
      </ContextCompactionGate>
    </View>
  );
}
function ContextBody(props: { hostId: string; workspaceId: string; active: boolean }) {
  const supported = useHostFeature(props.hostId, "ottoProfileMemory");
  const [profileId, select] = useState("");
  const selector = useMemo(
    () => <ProfileMemorySelector hostId={props.hostId} profileId={profileId} select={select} />,
    [props.hostId, profileId],
  );
  const memory = useMemo(
    () =>
      supported ? (
        <View style={styles.sources}>
          <ProfileMemoryPane
            hostId={props.hostId}
            workspaceId={props.workspaceId}
            profileId={profileId}
          />
        </View>
      ) : null,
    [supported, props.hostId, props.workspaceId, profileId],
  );
  if (!supported) return <ContextReportBody {...props} />;
  return (
    <ContextReportBody
      {...props}
      profileId={profileId}
      profileSelector={selector}
      memory={memory}
    />
  );
}
function ContextFrame({ hostId, workspaceId }: { hostId: string; workspaceId: string }) {
  const retained = useRetainedPanelActive();
  const visible = useAppVisible();
  return (
    <View style={styles.page} testID="otto-context-management">
      <ContextBody
        key={`${hostId}/${workspaceId}`}
        hostId={hostId}
        workspaceId={workspaceId}
        active={retained && visible}
      />
    </View>
  );
}
export function ContextManagementWorkspace(props: PluginWorkspacePanelProps) {
  return <ContextFrame hostId={props.host.id} workspaceId={props.workspaceId} />;
}
export function ContextManagementScreen(props: PluginScreenProps) {
  const paseo = usePaseo();
  const retained = useRetainedPanelActive();
  const visible = useAppVisible();
  const active = retained && visible;
  const [selected, setSelected] = useState(
    !props.params.projectHostId || props.params.projectHostId === props.host.id
      ? (props.params.workspaceId ?? "")
      : "",
  );
  const workspaces = useFetchQuery({
    dataShape: "list",
    staleTimeMs: 1000,
    queryKey: ["ottoContextWorkspaces", props.host.id],
    enabled: active,
    retry: false,
    queryFn: async () => (await paseo.workspaces.list()).entries,
  });
  const options = useMemo(
    () => [
      { value: "", label: "Choose a workspace" },
      ...(workspaces.data ?? []).map((workspace) => ({
        value: workspace.id,
        label: workspace.name ?? workspace.id,
      })),
    ],
    [workspaces.data],
  );
  return (
    <View style={styles.page} testID="otto-context-management-screen">
      <View style={featureBrowserStyles.toolbar}>
        <FeatureScopeSelect
          label="Workspace"
          value={selected}
          options={options}
          onChange={setSelected}
        />
        {workspaces.error ? (
          <Alert variant="error" description="Workspaces could not be read from this host." />
        ) : null}
      </View>
      {selected ? (
        <ContextBody
          key={`${props.host.id}/${selected}`}
          hostId={props.host.id}
          workspaceId={selected}
          active={active}
        />
      ) : (
        <FeatureEmptyState
          icon={Files}
          title="Choose a workspace"
          description="Select the workspace whose context you want to inspect."
        />
      )}
    </View>
  );
}
