import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { withUnistyles } from "react-native-unistyles";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import Copy from "lucide-react-native/icons/copy";
import Folder from "lucide-react-native/icons/folder";
import MonitorPlay from "lucide-react-native/icons/monitor-play";
import Play from "lucide-react-native/icons/play";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import Square from "lucide-react-native/icons/square";
import type { PreviewServer } from "@getpaseo/plugin/otto/preview";
import type { Theme } from "@/styles/theme";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { PaneContentToolbar, ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { PressRow } from "@/components/ui/press-row";
import { ScrollView } from "@/components/ui/scroll-view";
import { SearchField } from "@/components/ui/search-field";
import { SelectField } from "@/components/ui/select-field";
import { StatusBadge } from "@/components/ui/status-badge";
import { launchLabel, commandToStart, type PreviewCommand, type PreviewEntry } from "./inventory";
import { styles } from "./styles";

const FolderIcon = withUnistyles(Folder);
const PreviewIcon = withUnistyles(MonitorPlay);
const RefreshIcon = withUnistyles(RefreshCw);
const CopyIcon = withUnistyles(Copy);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const status = {
  ready: { label: "Ready", variant: "success" },
  starting: { label: "Starting", variant: "warning" },
  error: { label: "Error", variant: "error" },
  stopped: { label: "Stopped", variant: "muted" },
  configured: { label: "Not started", variant: "muted" },
} as const;

interface ServerListProps {
  entries: PreviewEntry[];
  selected: PreviewEntry;
  select(id: string): void;
}

function describe(entry: PreviewEntry) {
  if (!entry.server) return "Port " + entry.port;
  const process = entry.server.managed ? "Otto" : "External";
  return (
    process + " · " + entry.port + (entry.server.pid === null ? "" : " · PID " + entry.server.pid)
  );
}

function ServerPicker({ entries, selected, select }: ServerListProps) {
  const options = useMemo(
    () =>
      entries.map((entry) => ({
        id: entry.id,
        value: entry.id,
        label: entry.name + " · " + entry.port,
        description: status[entry.server?.status ?? "configured"].label + " · " + describe(entry),
      })),
    [entries],
  );
  return (
    <View style={styles.picker}>
      <SelectField
        label="Preview server"
        value={selected.id}
        selectedDisplay={options.find((item) => item.id === selected.id) ?? null}
        options={options}
        onChange={select}
        placeholder="Choose a server"
        emptyText="No matching servers"
        field={false}
        searchable={entries.length > 6}
        size="sm"
        triggerTestID="preview-server-picker"
      />
    </View>
  );
}

export function RefreshButton({
  label,
  refresh,
  disabled,
}: {
  label: string;
  refresh(): void;
  disabled: boolean;
}) {
  return (
    <ToolbarButton label={label} onPress={refresh} disabled={disabled}>
      <RefreshIcon size={14} uniProps={muted} />
    </ToolbarButton>
  );
}

export function ServerToolbar({
  cwd,
  entries,
  selected,
  select,
  compact,
  disabled,
  refresh,
  copySetup,
}: {
  cwd: string;
  entries: PreviewEntry[];
  selected: PreviewEntry | undefined;
  select(id: string): void;
  compact: boolean;
  copySetup?: () => void;
  disabled: boolean;
  refresh(): void;
}) {
  return (
    <PaneContentToolbar style={styles.toolbar}>
      {compact && selected && entries.length > 1 ? (
        <ServerPicker entries={entries} selected={selected} select={select} />
      ) : (
        <>
          <FolderIcon size={15} uniProps={muted} />
          <Text style={styles.path} numberOfLines={1} ellipsizeMode="middle" selectable>
            {cwd}
          </Text>
        </>
      )}
      {copySetup ? (
        <ToolbarButton label="Copy detection prompt" onPress={copySetup} disabled={disabled}>
          <CopyIcon size={14} uniProps={muted} />
        </ToolbarButton>
      ) : null}
      <RefreshButton label="Refresh servers" disabled={disabled} refresh={refresh} />
    </PaneContentToolbar>
  );
}

function ServerRow({
  entry,
  selected,
  select,
}: {
  entry: PreviewEntry;
  selected: boolean;
  select(id: string): void;
}) {
  const [hovered, setHovered] = useState(false);
  const enter = useCallback(() => setHovered(true), []);
  const leave = useCallback(() => setHovered(false), []);
  const choose = useCallback(() => select(entry.id), [select, entry.id]);
  const rowStyle = useMemo(
    () => [styles.row, hovered && styles.hovered, selected && styles.selected],
    [hovered, selected],
  );
  const accessibilityState = useMemo(() => ({ selected }), [selected]);
  const state = status[entry.server?.status ?? "configured"];
  const hint = describe(entry);
  return (
    <PressRow
      accessibilityRole="button"
      accessibilityLabel={entry.name + ", " + hint + ", " + state.label}
      accessibilityState={accessibilityState}
      onPress={choose}
      onPointerEnter={enter}
      onPointerLeave={leave}
      style={rowStyle}
      contentStyle={styles.rowContent}
      highlightStyle={styles.pressed}
      pressTargetStyle={styles.rowTarget}
    >
      <View style={styles.name}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {entry.name}
        </Text>
        <Text style={styles.caption} numberOfLines={1} ellipsizeMode="middle">
          {hint}
        </Text>
      </View>
      {entry.server ? <StatusBadge {...state} size="xs" /> : null}
    </PressRow>
  );
}

export function ServerList({ entries, selected, select }: ServerListProps) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const visible = term
    ? entries.filter((entry) => (entry.name + " " + describe(entry)).toLowerCase().includes(term))
    : entries;
  return (
    <View style={styles.page} testID="preview-server-list">
      <View style={styles.listHeading}>
        <Text style={styles.label}>Servers</Text>
        <Text style={styles.caption}>{entries.length}</Text>
      </View>
      {entries.length > 6 || search ? (
        <View style={styles.search}>
          <SearchField
            fullWidth
            size="sm"
            value={search}
            onChangeText={setSearch}
            placeholder="Search servers"
            clearAccessibilityLabel="Clear server search"
          />
        </View>
      ) : null}
      <ScrollView
        style={styles.page}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
      >
        {visible.length === 0 ? <Text style={styles.caption}>No matching servers</Text> : null}
        {visible.map((entry) => (
          <ServerRow
            key={entry.id}
            entry={entry}
            select={select}
            selected={entry.id === selected.id}
          />
        ))}
      </ScrollView>
    </View>
  );
}

export function PreviewSetup({
  copySetup,
  busy,
  invalid,
}: {
  copySetup(): void;
  busy: boolean;
  invalid: boolean;
}) {
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.center}>
      <View style={styles.setup}>
        <PreviewIcon size={28} uniProps={muted} />
        <Text style={styles.title}>
          {invalid ? "Check your launch configuration" : "Set up Preview servers"}
        </Text>
        <Text style={styles.setupHint}>
          {invalid
            ? "Fix .claude/launch.json in this workspace, then refresh the server list."
            : "Paste the detection prompt into a workspace chat to find your development servers and save them in .claude/launch.json."}
        </Text>
        <Button variant="default" leftIcon={Copy} onPress={copySetup} disabled={busy}>
          Copy detection prompt
        </Button>
      </View>
    </ScrollView>
  );
}

interface ServerControls {
  entry: PreviewEntry;
  busy: boolean;
  start(command: PreviewCommand): void;
  stop(server: PreviewServer): void;
  open(server: PreviewServer): void;
}

function ServerHeader({ entry, busy, start, stop, open }: ServerControls) {
  const { server } = entry;
  const command = commandToStart(entry);
  const begin = useCallback(() => {
    if (command) start(command);
  }, [command, start]);
  const stopServer = useCallback(() => {
    if (server) stop(server);
  }, [server, stop]);
  const openServer = useCallback(() => {
    if (server) open(server);
  }, [server, open]);
  const canOpen = server && (server.status !== "stopped" || server.browserId);
  const state = status[server?.status ?? "configured"];
  return (
    <View style={styles.header}>
      <View style={styles.summary}>
        <View style={styles.nameRow}>
          <Text style={styles.title} numberOfLines={1}>
            {entry.name}
          </Text>
          <StatusBadge {...state} size="xs" />
        </View>
        <Text selectable style={styles.caption} numberOfLines={2} ellipsizeMode="middle">
          {entry.server?.url ?? entry.command?.url}
        </Text>
      </View>
      <View style={styles.actions}>
        {command ? (
          <Button variant="default" leftIcon={Play} onPress={begin} disabled={busy}>
            Start or reuse
          </Button>
        ) : null}
        {canOpen ? (
          <Button
            variant={command ? "outline" : "default"}
            leftIcon={MonitorPlay}
            onPress={openServer}
            disabled={busy}
          >
            Open browser
          </Button>
        ) : null}
        {server?.managed ? (
          <Button
            variant="outline"
            leftIcon={Square}
            onPress={stopServer}
            disabled={busy || server.status === "stopped"}
          >
            Stop
          </Button>
        ) : null}
      </View>
    </View>
  );
}

function LaunchCommand({ command, tracked }: { command: PreviewCommand; tracked: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const toggle = useCallback(() => setExpanded((previous) => !previous), []);
  return (
    <View style={styles.launch}>
      {tracked ? (
        <Button
          variant="ghost"
          size="sm"
          leftIcon={expanded ? ChevronDown : ChevronRight}
          onPress={toggle}
        >
          Launch command
        </Button>
      ) : (
        <Text style={styles.label}>Launch command</Text>
      )}
      {!tracked || expanded ? (
        <>
          <Text style={styles.code} selectable>
            {launchLabel(command.command)}
          </Text>
          <Text style={styles.caption}>From .claude/launch.json · Port {command.port}</Text>
        </>
      ) : null}
    </View>
  );
}

export function ServerDetail({ children, ...props }: ServerControls & { children: ReactNode }) {
  const { entry } = props;
  const { command, server } = entry;
  return (
    <View style={styles.page} testID="preview-server-detail">
      <ServerHeader {...props} />
      <ScrollView style={styles.page} contentContainerStyle={styles.detail}>
        {server?.error ? <Alert variant="error" description={server.error} /> : null}
        {server ? (
          <Text style={styles.caption}>
            {server.managed ? describe(entry) : "External server. Only its owner can stop it."}
          </Text>
        ) : null}
        {command ? <LaunchCommand command={command} tracked={Boolean(server)} /> : null}
        {children}
      </ScrollView>
    </View>
  );
}
