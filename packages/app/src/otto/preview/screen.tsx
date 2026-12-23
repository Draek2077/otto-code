import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import {
  readPreviewConfig,
  startPreviewServer,
  stopPreviewServer,
  openPreviewBrowser,
  readPreviewLogs,
  type PreviewServer,
} from "@getpaseo/plugin/otto/preview";
import { FeatureSplit } from "../ui/feature-split";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Alert } from "@/components/ui/alert";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useFetchQuery } from "@/data/query";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppVisible } from "@/hooks/use-app-visible";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { useIsCompactFormFactor } from "@/constants/layout";
import { confirmDialog } from "@/utils/confirm-dialog";
import { copyToClipboard } from "@/utils/copy-to-clipboard";
import { PreviewActions } from "./action-model";
import { PreviewSetup, ServerDetail, ServerList, ServerToolbar, RefreshButton } from "./cards";
import { previewEntries, type PreviewCommand } from "./inventory";
import { styles } from "./styles";
import { useRevealBrowser } from "@/otto/browser/host/reveal";
const levels = [
  { value: "all", label: "All output" },
  { value: "error", label: "Errors" },
];
const setupPrompt =
  "Detect this workspace's development servers and their real commands. Reuse an existing .claude/launch.json; if missing, create it using the format from preview_start. Do not change ports to avoid a running server. Ask me which servers to start, then use preview_start for the ones I choose. Verify against the returned browserId with browser tools.";
function PreviewLogs({
  scope,
  server,
  active,
}: {
  scope: { hostId: string; workspaceId: string };
  server: PreviewServer;
  active: boolean;
}) {
  const read = useRpc(readPreviewLogs);
  const serverId = server.id;
  const [level, setLevel] = useState("all");
  const logs = useFetchQuery({
    dataShape: "list",
    staleTimeMs: 1000,
    queryKey: ["ottoPreviewLogs", scope.hostId, scope.workspaceId, serverId, server.status, level],
    enabled: active,
    retry: false,
    queryFn: async () => {
      const result = await read({
        ...scope,
        serverId,
        lines: 200,
        level: level === "error" ? "error" : "all",
      });
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
  });
  const { refetch: refetchLogs } = logs;
  const refresh = useCallback(async () => {
    await refetchLogs();
  }, [refetchLogs]);
  return (
    <View style={styles.output} testID="preview-output">
      <View style={styles.logToolbar}>
        <SegmentedControl size="sm" options={levels} value={level} onValueChange={setLevel} />
        <RefreshButton
          label="Refresh output"
          refresh={refresh}
          disabled={!active || logs.isFetching}
        />
      </View>
      {logs.error ? (
        <Alert variant="error" description="Output could not be read from this host." />
      ) : null}
      {logs.isLoading ? (
        <LoadingSpinner color={styles.spinner.color} accessibilityLabel="Loading output" />
      ) : null}
      {logs.data ? (
        <Text selectable style={styles.code}>
          {logs.data.length
            ? logs.data.map((line) => "[" + line.source + "] " + line.text).join("\n")
            : "No matching output yet."}
        </Text>
      ) : null}
      <Text style={styles.caption}>Up to 200 recent lines. Refresh to read new output.</Text>
    </View>
  );
}

function usePreviewConfig(props: PluginWorkspacePanelProps) {
  const read = useRpc(readPreviewConfig);
  const retained = useRetainedPanelActive(),
    visible = useAppVisible(),
    connected = useHostRuntimeIsConnected(props.host.id);
  const active = retained && visible && connected;
  const scope = useMemo(
    () => ({ hostId: props.host.id, workspaceId: props.workspaceId }),
    [props.host.id, props.workspaceId],
  );
  const config = useFetchQuery({
    dataShape: "value",
    staleTimeMs: 1000,
    queryKey: ["ottoPreviewConfig", scope.hostId, scope.workspaceId],
    enabled: active,
    retry: false,
    refetchInterval: active ? 3000 : false,
    queryFn: async () => {
      const result = await read(scope);
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
  });
  const { refetch: refetchConfig } = config;
  const refresh = useCallback(async () => {
    await refetchConfig();
  }, [refetchConfig]);
  const entries = useMemo(
    () => (config.data ? previewEntries(config.data.commands, config.data.servers) : []),
    [config.data],
  );
  return {
    scope,
    config,
    active,
    connected,
    refresh,
    entries,
    cwd: config.data?.cwd ?? "Preview servers",
    issue: config.data?.configError,
  };
}

export function PreviewWorkspace(props: PluginWorkspacePanelProps) {
  const revealBrowser = useRevealBrowser(props.host.id, props.workspaceId);
  const { scope, config, active, connected, refresh, entries, cwd, issue } =
    usePreviewConfig(props);
  const start = useRpc(startPreviewServer),
    stop = useRpc(stopPreviewServer),
    open = useRpc(openPreviewBrowser);
  const compact = useIsCompactFormFactor();
  const [narrow, setNarrow] = useState(true);
  const measure = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    if (layout.width > 0 && layout.height > 0) setNarrow(layout.width < 640);
  }, []);
  const [selectedId, setSelectedId] = useState("");
  const [actions] = useState(() => new PreviewActions());
  const state = useSyncExternalStore(actions.subscribe, actions.getSnapshot, actions.getSnapshot);
  useEffect(() => (active ? actions.activate() : undefined), [active, actions]);
  const begin = useCallback(
    (command: PreviewCommand) => {
      let startedId = "";
      void actions.run(
        () =>
          confirmDialog({
            title: "Start Preview server?",
            message: `${command.name}\n${cwd}\n${command.command}\n${command.url}\n\nReuse the existing server if it is already running.`,
            confirmLabel: "Start or reuse",
          }),
        async () => {
          const result = await start({
            ...scope,
            name: command.name,
            commandRevision: command.commandRevision,
            userApprovedStart: true,
          });
          if (!result.ok) throw new Error(result.error.message);
          startedId = result.value.server.id;
          return (
            result.value.browserError ??
            "The server is tracked. Its designated browser is available."
          );
        },
        async () => {
          setSelectedId(startedId);
          await refresh();
        },
      );
    },
    [actions, cwd, refresh, scope, start],
  );
  const end = useCallback(
    (server: PreviewServer) => {
      void actions.run(
        () =>
          confirmDialog({
            title: "Stop Preview server?",
            message: `Stop the Otto-owned ${server.name} process tree? Its browser tab stays open.`,
            confirmLabel: "Stop",
            destructive: true,
          }),
        async () => {
          const result = await stop({ ...scope, serverId: server.id, userApprovedStop: true });
          if (!result.ok) throw new Error(result.error.message);
          return "The owned process tree stopped.";
        },
        refresh,
      );
    },
    [actions, refresh, scope, stop],
  );
  const openBrowser = useCallback(
    (server: PreviewServer) => {
      void actions.run(
        async () => true,
        async () => {
          const result = await open({ ...scope, serverId: server.id });
          if (!result.ok) throw new Error(result.error.message);
          await revealBrowser(result.value.browserId);
          return "The designated browser tab is open.";
        },
        refresh,
      );
    },
    [actions, open, refresh, scope, revealBrowser],
  );
  const copySetup = useCallback(() => {
    void actions.run(
      async () => true,
      async () => {
        await copyToClipboard(setupPrompt);
        return "Detection prompt copied. Paste it into a chat for this workspace.";
      },
      async () => {},
    );
  }, [actions]);
  const busy = !active || state.busy;
  const selected = entries.find((entry) => entry.id === selectedId) ?? entries[0];
  const inline = compact || narrow;
  const failed = Boolean(config.error);
  const showSetup = Boolean(config.data) && !selected && !failed;
  return (
    <View style={styles.page} testID="otto-preview-servers" onLayout={measure}>
      <ServerToolbar
        cwd={cwd}
        entries={entries}
        selected={selected}
        select={setSelectedId}
        compact={inline}
        refresh={refresh}
        disabled={busy || config.isFetching}
        copySetup={selected && !config.data?.commands.length ? copySetup : undefined}
      />
      <PreviewMessages
        connected={connected}
        failed={failed}
        error={state.error}
        notice={state.notice}
        issue={issue}
      />
      {config.isLoading && active ? (
        <View style={styles.center}>
          <LoadingSpinner
            color={styles.spinner.color}
            accessibilityLabel="Loading Preview servers"
          />
        </View>
      ) : null}
      {showSetup ? (
        <PreviewSetup busy={busy} copySetup={copySetup} invalid={Boolean(issue)} />
      ) : null}
      {selected ? (
        <FeatureSplit name="preview" listVisible={!inline} detailVisible>
          <ServerList entries={entries} selected={selected} select={setSelectedId} />
          <ServerDetail
            key={selected.id}
            entry={selected}
            busy={busy || failed}
            start={begin}
            stop={end}
            open={openBrowser}
          >
            {selected.server ? (
              <PreviewLogs scope={scope} server={selected.server} active={active} />
            ) : null}
          </ServerDetail>
        </FeatureSplit>
      ) : null}
    </View>
  );
}

function PreviewMessages({
  connected,
  failed,
  error,
  notice,
  issue,
}: {
  connected: boolean;
  failed: boolean;
  error: string;
  notice: string;
  issue: string | null | undefined;
}) {
  if (connected && !failed && !error && !notice && !issue) return null;
  return (
    <View style={styles.messages}>
      {!connected ? (
        <Alert
          variant="warning"
          description="Reconnect to this workspace's host to manage Preview servers."
        />
      ) : null}
      {failed && connected ? (
        <Alert
          variant="error"
          description="Preview servers could not be read. Refresh before another lifecycle action."
        />
      ) : null}
      {issue ? <Alert variant="error" description={issue} /> : null}
      {error ? <Alert variant="error" description={error} /> : null}
      {notice ? (
        <Text style={styles.caption} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}
    </View>
  );
}
