import { useCallback, useEffect, useMemo, useState, type ComponentType } from "react";
import { ScrollView, View, Text, type LayoutChangeEvent } from "react-native";
import { FeatureSplit } from "../ui/feature-split";
import ArrowLeft from "lucide-react-native/icons/arrow-left";
import CalendarClock from "lucide-react-native/icons/calendar-clock";
import Plus from "lucide-react-native/icons/plus";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import {
  FeatureListRow,
  FeatureEmptyState,
  featureBrowserStyles as browser,
} from "../ui/feature-browser";
import { ScheduleSummarySchema } from "@getpaseo/protocol/schedule/types";
import type {
  ScheduleDocument,
  ScheduleListItem,
  ScheduleRef,
} from "@getpaseo/plugin/otto/schedules";
import { MenuHeader } from "@/components/headers/menu-header";
import { HostFilter } from "@/components/hosts/host-filter";
import { ALL_HOSTS_OPTION_ID } from "@/components/hosts/host-picker";
import { ScheduleFormSheet } from "@/components/schedules/schedule-form-sheet";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SearchField } from "@/components/ui/search-field";
import { useProjects } from "@/hooks/use-projects";
import { useAggregatedAgents } from "@/hooks/use-aggregated-agents";
import { useHosts, useHostRuntimeConnectionStatuses } from "@/runtime/host-runtime";
import { useHostFeatureMap } from "@/runtime/host-features";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useAppVisible } from "@/hooks/use-app-visible";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { ScheduleActivity } from "./activity";
import { confirmDialog } from "@/utils/confirm-dialog";
import { formatCadence, formatNextRun } from "@/utils/schedule-format";
import { scheduleProjectChoices } from "./project-choices";
import type { ScheduleApi } from "./api";
import type { ScheduleSources } from "./sources";
import { bindScheduleHost } from "./host-api";
import { useScheduleAvailability } from "./availability";
import { ScheduleChoice } from "./fields";
import { ScheduleEditor } from "./editor";
import { ScheduleDetail } from "./detail";
import { ScheduleStorage } from "./storage";
import { ScheduleTransfer } from "./transfer";
import { LegacyScheduleList } from "./legacy-list";
import { useScheduleLibrary } from "./use-library";
import type { ScheduleProjectChoice } from "./native-fields";
import { styles } from "./styles";

interface Host {
  serverId: string;
  label: string;
}
interface Binding extends Host {
  api: ScheduleApi;
  sources: ScheduleSources;
}
type Selection =
  | { kind: "detail"; ref: ScheduleRef }
  | { kind: "edit"; project: ScheduleProjectChoice; document: ScheduleDocument | null; key: string }
  | { kind: "storage"; hostId: string; projectId: string | null }
  | { kind: "transfer"; document: ScheduleDocument; projectId: string }
  | null;
const STATUSES = [
  { value: "", label: "All", testID: "schedules-filter-all" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "completed", label: "Completed" },
];
function selectionHost(selection: Selection) {
  if (!selection) return undefined;
  switch (selection.kind) {
    case "detail":
      return selection.ref.scope.hostId;
    case "edit":
      return selection.project.target.serverId;
    case "storage":
      return selection.hostId;
    case "transfer":
      return selection.document.ref.scope.hostId;
  }
}

const targetNames = {
  agent: "Heartbeat",
  "new-agent": "New chat",
  workflow: "Workflow",
  "artifact-update": "Artifact update",
};

function Item({
  item,
  selected,
  open,
}: {
  item: ScheduleListItem;
  selected: boolean;
  open(ref: ScheduleRef): void;
}) {
  const select = useCallback(() => open(item.ref), [open, item.ref]);
  const name = item.name?.trim() || item.promptPreview.trim() || item.ref.id;
  const next = item.status === "active" ? formatNextRun(item.nextRunAt) : "";
  const metadata = [
    formatCadence(item.cadence),
    targetNames[item.target.type],
    next ? `Next ${next}` : item.ref.location,
  ].join(" · ");
  return (
    <View style={styles.item}>
      <FeatureListRow
        testID={"otto-schedule-" + item.ref.id}
        icon={CalendarClock}
        label={name}
        description={metadata}
        meta={STATUSES.find((choice) => choice.value === item.status)?.label}
        selected={selected}
        onPress={select}
        accessibilityLabel={"Open schedule " + name}
      />
      {item.repairReason ? <Alert variant="error" description={item.repairReason} /> : null}
      {item.transfer?.phase === "pending" ? (
        <Alert description={`Transfer ${item.transfer.operationId} needs inspection.`} />
      ) : null}
    </View>
  );
}
type ListState = "empty" | "populated";
interface HostReport {
  state: ListState;
  total: number;
}
function useHostLists() {
  const [states, setStates] = useState<ReadonlyMap<string, HostReport>>(() => new Map());
  const report = useCallback((hostId: string, state: HostReport | undefined) => {
    setStates((previous) => {
      if (previous.get(hostId) === state) return previous;
      const next = new Map(previous);
      if (state) next.set(hostId, state);
      else next.delete(hostId);
      return next;
    });
  }, []);
  return { states, report };
}

function visibleListState(
  states: ReadonlyMap<string, HostReport>,
  visible: Host[],
  legacy: string[],
): ListState | null {
  if (visible.some((host) => states.get(host.serverId)?.state === "populated")) return "populated";
  if (
    legacy.length ||
    !visible.length ||
    visible.some((host) => states.get(host.serverId)?.state !== "empty")
  )
    return null;
  return "empty";
}

function ScheduleCount({
  states,
  visible,
  legacy,
}: {
  states: ReadonlyMap<string, HostReport>;
  visible: Host[];
  legacy: string[];
}) {
  if (!visible.length || legacy.length || visible.some((host) => !states.has(host.serverId)))
    return null;
  const total = visible.reduce((sum, host) => sum + (states.get(host.serverId)?.total ?? 0), 0);
  return <Text style={styles.muted}>{total === 1 ? "1 schedule" : total + " schedules"}</Text>;
}

function ScheduleHint({
  state,
  filtered,
  project,
}: {
  state: ListState;
  filtered: boolean;
  project: boolean;
}) {
  if (state === "populated")
    return (
      <FeatureEmptyState
        icon={CalendarClock}
        title="Select a schedule"
        description="Review its target, run history and storage location."
      />
    );
  if (filtered)
    return (
      <FeatureEmptyState
        icon={CalendarClock}
        title="No matching schedules"
        description="Try a different search or status filter."
      />
    );
  return (
    <FeatureEmptyState
      icon={CalendarClock}
      title="No schedules yet"
      description={
        project
          ? "Create a schedule to run a chat, workflow or artifact update automatically."
          : "Choose a project to schedule a chat, workflow or artifact update."
      }
    />
  );
}

function HostList({
  binding,
  projectId,
  selected,
  query,
  status,
  connected,
  open,
  changed,
  report,
}: {
  binding: Binding;
  projectId: string | null;
  selected: ScheduleRef | null;
  query: string;
  status: "active" | "paused" | "completed" | undefined;
  connected: boolean;
  open(ref: ScheduleRef): void;
  changed(hostId: string): void;
  report(hostId: string, state: HostReport | undefined): void;
}) {
  if (!connected)
    return (
      <Alert
        description={`Reconnect ${binding.label} to inspect its Schedules. No local copy is created.`}
      />
    );
  return (
    <ConnectedHostList
      binding={binding}
      selected={selected}
      projectId={projectId}
      query={query}
      status={status}
      open={open}
      changed={changed}
      report={report}
    />
  );
}
function ConnectedHostList({
  binding,
  selected,
  projectId,
  query,
  status,
  open,
  changed,
  report,
}: Omit<Parameters<typeof HostList>[0], "connected">) {
  const [cursor, setCursor] = useState({ query, status, offset: 0 }),
    [diagnosticOffset, setDiagnosticOffset] = useState(0);
  const offset = cursor.query === query && cursor.status === status ? cursor.offset : 0;
  const scope = useMemo(
    () => ({ hostId: binding.serverId, projectId }),
    [binding.serverId, projectId],
  );
  const input = useMemo(
    () => ({ query, status, offset, diagnosticOffset }),
    [query, status, offset, diagnosticOffset],
  );
  const { page, watchError, refresh } = useScheduleLibrary(binding.api, scope, input);
  const total = page.data?.total;
  const populated = Boolean(page.data?.items.length);
  const readable = !page.error && (populated || !offset);
  useEffect(() => {
    if (!readable || total === undefined) return;
    report(binding.serverId, { state: populated ? "populated" : "empty", total });
    return () => report(binding.serverId, undefined);
  }, [binding.serverId, populated, total, report, readable]);
  const version = page.data?.version;
  useEffect(() => {
    if (version !== undefined) changed(binding.serverId);
  }, [version, changed, binding.serverId]);
  const previous = useCallback(
    () => setCursor({ query, status, offset: Math.max(0, offset - 50) }),
    [query, status, offset],
  );
  const next = useCallback(
    () => setCursor({ query, status, offset: offset + 50 }),
    [query, status, offset],
  );
  const problems = useCallback(() => setDiagnosticOffset((value) => value + 50), []);
  const firstProblems = useCallback(() => setDiagnosticOffset(0), []);
  return (
    <View style={styles.results}>
      <View style={styles.hostRow}>
        <Text style={styles.hostLabel} numberOfLines={1}>
          {binding.label}
        </Text>
        <Button
          variant="ghost"
          size="sm"
          leftIcon={RefreshCw}
          accessibilityLabel="Refresh Schedules"
          onPress={refresh}
          disabled={page.isFetching}
          loading={page.isFetching}
        />
      </View>
      {page.error ? (
        <Alert
          variant="error"
          description="Schedules could not be read from this host. Reconnect and refresh; retained records remain at their origins."
        />
      ) : null}
      {!page.data && page.isPending ? <Text style={styles.muted}>Loading Schedules...</Text> : null}
      {page.data ? (
        <>
          {offset > 0 && !page.data.items.length ? (
            <Text style={styles.quiet}>
              No schedules on this page. Go back to the previous results.
            </Text>
          ) : null}
          {page.data.items.map((item) => (
            <Item
              key={JSON.stringify(item.ref)}
              item={item}
              open={open}
              selected={
                selected?.id === item.ref.id &&
                selected.location === item.ref.location &&
                selected.scope.hostId === item.ref.scope.hostId &&
                selected.scope.projectId === item.ref.scope.projectId
              }
            />
          ))}
          {page.data.diagnostics.map((problem, i) => (
            <Alert
              key={`${diagnosticOffset + i}:${problem.code}`}
              variant="error"
              description={problem.message}
            />
          ))}
          <SchedulePages
            offset={offset}
            total={page.data.total}
            pending={page.isFetching}
            diagnosticOffset={diagnosticOffset}
            diagnosticTotal={page.data.diagnosticTotal}
            previous={previous}
            next={next}
            firstProblems={firstProblems}
            problems={problems}
          />
        </>
      ) : null}
      {watchError ? <Alert variant="error" description={watchError} /> : null}
    </View>
  );
}
function SchedulePages({
  offset,
  total,
  pending,
  diagnosticOffset,
  diagnosticTotal,
  previous,
  next,
  firstProblems,
  problems,
}: {
  offset: number;
  total: number;
  pending: boolean;
  diagnosticOffset: number;
  diagnosticTotal: number;
  previous(): void;
  next(): void;
  firstProblems(): void;
  problems(): void;
}) {
  const paged = offset > 0 || total > 50;
  if (!paged && !diagnosticOffset && diagnosticTotal <= 50) return null;
  return (
    <View style={styles.actions}>
      {paged ? (
        <>
          <Button variant="ghost" size="sm" onPress={previous} disabled={offset === 0 || pending}>
            Previous schedules
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onPress={next}
            disabled={offset + 50 >= total || pending}
          >
            More schedules
          </Button>
        </>
      ) : null}
      {diagnosticOffset > 0 ? (
        <Button variant="ghost" size="sm" onPress={firstProblems}>
          First diagnostics
        </Button>
      ) : null}
      {diagnosticOffset + 50 < diagnosticTotal ? (
        <Button variant="ghost" size="sm" onPress={problems}>
          More diagnostics
        </Button>
      ) : null}
    </View>
  );
}
export function OttoSchedulesEntry({ Legacy }: { Legacy: ComponentType }) {
  const visible = useAppVisible(),
    retained = useRetainedPanelActive();
  const hosts = useHosts();
  const ids = useMemo(() => hosts.map((host) => host.serverId), [hosts]);
  const availability = useScheduleAvailability(ids);
  const enabled = useMemo(
    () => hosts.filter((host) => availability.get(host.serverId) === true),
    [hosts, availability],
  );
  // A connecting secondary host must not block the native UI on a ready older host.
  if (hosts.length && hosts.every((host) => availability.get(host.serverId) === null))
    return (
      <View style={styles.page}>
        <MenuHeader title="Schedules" />
        <View style={styles.content}>
          <Text style={styles.muted}>Connecting to Schedules hosts...</Text>
        </View>
      </View>
    );
  if (!enabled.length) return <Legacy />;
  return (
    <ScheduleActivity.Provider value={visible && retained}>
      <OwnedSchedules hosts={hosts} capable={enabled} />
    </ScheduleActivity.Provider>
  );
}
function OwnedSchedules({ hosts, capable }: { hosts: Host[]; capable: Host[] }) {
  const compact = useIsCompactFormFactor(),
    { projects } = useProjects(),
    { agents } = useAggregatedAgents({ includeArchived: true });
  const ids = useMemo(() => hosts.map((row) => row.serverId), [hosts]);
  const statuses = useHostRuntimeConnectionStatuses(ids),
    multiplicity = useHostFeatureMap(ids, "workspaceMultiplicity");
  const bindings = useMemo<Binding[]>(
    () => capable.map((host) => ({ ...host, ...bindScheduleHost(host.serverId) })),
    [capable],
  );
  const choices = useMemo(
    () =>
      scheduleProjectChoices(
        projects,
        bindings.map((row) => row.serverId),
        multiplicity,
      ),
    [projects, bindings, multiplicity],
  );
  return (
    <ScheduleDirectory
      hosts={hosts}
      bindings={bindings}
      choices={choices}
      statuses={statuses}
      agents={agents}
      compact={compact}
    />
  );
}
function ScheduleDirectory({
  hosts,
  bindings,
  choices,
  statuses,
  agents,
  compact,
}: {
  hosts: Host[];
  bindings: Binding[];
  choices: ScheduleProjectChoice[];
  statuses: ReturnType<typeof useHostRuntimeConnectionStatuses>;
  agents: ReturnType<typeof useAggregatedAgents>["agents"];
  compact: boolean;
}) {
  const [host, setHost] = useState(ALL_HOSTS_OPTION_ID),
    [project, setProject] = useState(""),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState<"active" | "paused" | "completed" | undefined>();
  const [selection, setSelection] = useState<Selection>(null),
    [error, setError] = useState("");
  const [refreshSignal, setRefreshSignal] = useState(0);
  const selectedHost = selectionHost(selection);
  const changed = useCallback(
    (hostId: string) => {
      if (hostId === selectedHost) setRefreshSignal((value) => value + 1);
    },
    [selectedHost],
  );
  const [legacyEdit, setLegacyEdit] = useState<{
    serverId: string;
    document: ScheduleDocument;
  } | null>(null);
  const projectChoice = choices.find((row) => row.target.optionId === project);
  const filtered = bindings.filter(
    (row) =>
      (host === ALL_HOSTS_OPTION_ID || row.serverId === host) &&
      (!projectChoice || row.serverId === projectChoice.target.serverId),
  );
  const oldHosts = useMemo(
    () =>
      hosts
        .filter(
          (row) =>
            !bindings.some((binding) => binding.serverId === row.serverId) &&
            (host === ALL_HOSTS_OPTION_ID || host === row.serverId),
        )
        .map((row) => row.serverId),
    [hosts, bindings, host],
  );
  const projectOptions = useMemo(
    () => [
      { value: "", label: "All projects" },
      ...choices
        .filter((row) => host === ALL_HOSTS_OPTION_ID || row.target.serverId === host)
        .map((row) => ({
          value: row.target.optionId,
          label: `${row.label} · ${row.target.serverName}`,
        })),
    ],
    [choices, host],
  );
  const guard = useCallback(
    async () =>
      selection?.kind !== "edit" ||
      (await confirmDialog({
        title: "Leave Schedule draft?",
        message:
          "Discard this local draft? Saved records and any accepted work stay on the owning host.",
        confirmLabel: "Discard draft",
      })),
    [selection?.kind],
  );
  const chooseHost = useCallback(
    async (value: string) => {
      if (await guard()) {
        setHost(value);
        setProject("");
        setSelection(null);
        setError("");
      }
    },
    [guard],
  );
  const chooseProject = useCallback(
    async (value: string) => {
      if (await guard()) {
        setProject(value);
        setSelection(null);
        setError("");
      }
    },
    [guard],
  );
  const chooseStatus = useCallback((value: string) => {
    if (value === "active" || value === "paused" || value === "completed") setStatus(value);
    else setStatus(undefined);
  }, []);
  const open = useCallback(
    async (ref: ScheduleRef) => {
      if (await guard()) {
        setSelection({ kind: "detail", ref });
        setError("");
      }
    },
    [guard],
  );
  const create = useCallback(async () => {
    if (projectChoice && (await guard()))
      setSelection({
        kind: "edit",
        project: projectChoice,
        document: null,
        key: `new-${Date.now()}`,
      });
  }, [projectChoice, guard]);
  // A late completion belongs only to the selection that started it, even
  // when another host or store has a Schedule with the same ID.
  const close = useCallback(() => {
    setSelection((current) => (current === selection ? null : current));
  }, [selection]);
  const closeSelection = useCallback(async () => {
    if (await guard()) setSelection(null);
  }, [guard]);
  const saved = useCallback(
    (document: ScheduleDocument) => setSelection({ kind: "detail", ref: document.ref }),
    [],
  );
  const edit = useCallback(
    (document: ScheduleDocument) => {
      if (
        !document.ref.scope.projectId &&
        (document.schedule.target.type === "agent" || document.schedule.target.type === "new-agent")
      ) {
        setLegacyEdit({ serverId: document.ref.scope.hostId, document });
        return;
      }
      const current = choices.find(
        (row) =>
          row.target.serverId === document.ref.scope.hostId &&
          row.projectId === document.ref.scope.projectId,
      );
      if (!current) {
        setError(
          "Choose the canonical owning project before editing this Schedule. Unassigned legacy records can be copied or moved into an explicitly selected project.",
        );
        return;
      }
      setSelection({ kind: "edit", document, project: current, key: JSON.stringify(document.ref) });
    },
    [choices],
  );
  const transferred = useCallback(
    (document: ScheduleDocument) => {
      const projectId =
        document.ref.scope.projectId ??
        (projectChoice?.target.serverId === document.ref.scope.hostId
          ? projectChoice.projectId
          : null);
      if (!projectId) {
        setError(
          "Choose a project on this owning host before transferring an unassigned legacy Schedule.",
        );
        return;
      }
      setSelection({ kind: "transfer", document, projectId });
    },
    [projectChoice],
  );
  const storage = useCallback(async () => {
    const hostId =
      projectChoice?.target.serverId ??
      (host === ALL_HOSTS_OPTION_ID && bindings.length === 1 ? bindings[0].serverId : host);
    if (!bindings.some((row) => row.serverId === hostId)) {
      setError("Choose an upgraded host to configure Schedules storage.");
      return;
    }
    if (await guard())
      setSelection({ kind: "storage", hostId, projectId: projectChoice?.projectId ?? null });
  }, [projectChoice, host, bindings, guard]);
  const closeLegacy = useCallback(() => setLegacyEdit(null), []);
  const { states, report } = useHostLists();
  const listState = visibleListState(states, filtered, oldHosts);
  const filtering = Boolean(query || status);
  const selectedHostId = selectionHost(selection);
  const [narrow, setNarrow] = useState(false);
  const measure = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    if (layout.width > 0 && layout.height > 0) setNarrow(layout.width < 720);
  }, []);
  const singlePane = compact || narrow;
  const drillDown = singlePane && !!selection;
  const selectedRef = selection?.kind === "detail" ? selection.ref : null;
  const selectedBinding = bindings.find((row) => row.serverId === selectedHostId);
  const selectedAgents = useMemo(
    () =>
      agents
        .filter((row) => row.serverId === selectedHostId && !row.archivedAt)
        .map((row) => ({ value: row.id, label: row.title ?? row.id })),
    [agents, selectedHostId],
  );
  return (
    <View style={styles.page} testID="otto-schedules-page" onLayout={measure}>
      <MenuHeader title="Schedules" />
      <ScheduleToolbar
        hosts={hosts}
        host={host}
        chooseHost={chooseHost}
        project={project}
        projectOptions={projectOptions}
        chooseProject={chooseProject}
        status={status}
        chooseStatus={chooseStatus}
        create={create}
        storage={storage}
        canCreate={Boolean(projectChoice)}
        selection={selection}
        close={closeSelection}
        drillDown={drillDown}
      />
      {error ? <Alert variant="error" description={error} /> : null}
      {/* Keep the library mounted while its watch feeds compact detail. */}
      <FeatureSplit
        name="schedules"
        listVisible={!drillDown}
        detailVisible={!singlePane || drillDown}
      >
        <View style={styles.pane}>
          <View style={styles.search}>
            <View style={styles.searchField}>
              <SearchField
                fullWidth
                size="sm"
                value={query}
                onChangeText={setQuery}
                clearAccessibilityLabel="Clear schedule search"
                accessibilityLabel="Search schedules"
                placeholder="Search schedules"
              />
            </View>
            <ScheduleCount states={states} visible={filtered} legacy={oldHosts} />
          </View>
          <ScrollView
            style={styles.pane}
            contentContainerStyle={browser.listBody}
            keyboardShouldPersistTaps="handled"
          >
            {filtered.map((binding) => (
              <HostList
                key={JSON.stringify([binding.serverId, projectChoice?.projectId])}
                binding={binding}
                projectId={projectChoice?.projectId ?? null}
                selected={selectedRef}
                query={query}
                status={status}
                connected={statuses.get(binding.serverId) === "online"}
                open={open}
                changed={changed}
                report={report}
              />
            ))}
            {oldHosts.length ? (
              <LegacyScheduleList
                serverIds={oldHosts}
                selectedHost={host === ALL_HOSTS_OPTION_ID ? null : host}
              />
            ) : null}
            {singlePane && listState === "empty" ? (
              <ScheduleHint
                state={listState}
                filtered={filtering}
                project={Boolean(projectChoice)}
              />
            ) : null}
          </ScrollView>
        </View>
        <>
          {selection && selectedBinding ? (
            <SelectedContent
              key={JSON.stringify(selection)}
              selection={selection}
              binding={selectedBinding}
              agents={selectedAgents}
              edit={edit}
              transferred={transferred}
              saved={saved}
              close={close}
              refreshSignal={refreshSignal}
            />
          ) : null}
          {!selection && !singlePane && listState ? (
            <View style={styles.pane}>
              <ScheduleHint
                state={listState}
                filtered={filtering}
                project={Boolean(projectChoice)}
              />
            </View>
          ) : null}
        </>
      </FeatureSplit>
      {legacyEdit ? (
        <ScheduleFormSheet
          serverId={legacyEdit.serverId}
          visible
          onClose={closeLegacy}
          mode="edit"
          schedule={ScheduleSummarySchema.parse(legacyEdit.document.schedule)}
        />
      ) : null}
    </View>
  );
}
interface ToolbarProps {
  hosts: Host[];
  host: string;
  chooseHost(value: string): void;
  project: string;
  projectOptions: { value: string; label: string }[];
  chooseProject(value: string): void;
  status?: string;
  chooseStatus(value: string): void;
  canCreate: boolean;
  create(): void;
  storage(): void;
  close(): void;
  drillDown: boolean;
  selection: Selection;
}

function ScheduleToolbar(props: ToolbarProps) {
  return (
    <View style={browser.toolbar}>
      {props.drillDown ? (
        <Button variant="ghost" size="sm" leftIcon={ArrowLeft} onPress={props.close}>
          Back to schedules
        </Button>
      ) : (
        <>
          {props.hosts.length > 1 ? (
            <HostFilter
              hosts={props.hosts}
              selectedHost={props.host}
              onSelectHost={props.chooseHost}
              triggerTestID="schedules-host-filter"
            />
          ) : null}
          <View style={browser.picker}>
            <ScheduleChoice
              label="Project"
              value={props.project}
              options={props.projectOptions}
              change={props.chooseProject}
              testID="schedule-scope-project"
              above={false}
              toolbar
            />
          </View>
          <SegmentedControl
            size="sm"
            options={STATUSES}
            value={props.status ?? ""}
            onValueChange={props.chooseStatus}
            style={styles.statusFilter}
            testID="schedules-status-filter"
          />
        </>
      )}
      <View style={browser.push}>
        {props.selection && !props.drillDown ? (
          <Button variant="ghost" size="sm" onPress={props.close}>
            Close selection
          </Button>
        ) : null}
        {props.selection?.kind !== "storage" ? (
          <Button variant="ghost" size="sm" onPress={props.storage}>
            Storage
          </Button>
        ) : null}
        {!props.drillDown && props.selection?.kind !== "edit" ? (
          <Button
            variant="default"
            size="sm"
            leftIcon={Plus}
            onPress={props.create}
            disabled={!props.canCreate}
            testID="schedules-new-button"
          >
            New schedule
          </Button>
        ) : null}
      </View>
    </View>
  );
}

function SelectedContent({
  selection,
  binding,
  agents,
  edit,
  transferred,
  saved,
  close,
  refreshSignal,
}: {
  selection: NonNullable<Selection>;
  binding: Binding;
  agents: { value: string; label: string }[];
  edit(document: ScheduleDocument): void;
  transferred(document: ScheduleDocument): void;
  saved(document: ScheduleDocument): void;
  close(): void;
  refreshSignal: number;
}) {
  switch (selection.kind) {
    case "detail":
      return (
        <ScheduleDetail
          api={binding.api}
          reference={selection.ref}
          onDeleted={close}
          edit={edit}
          transferred={transferred}
          refreshSignal={refreshSignal}
        />
      );
    case "edit":
      return (
        <ScheduleEditor
          api={binding.api}
          sources={binding.sources}
          project={selection.project}
          document={selection.document}
          agents={agents}
          saved={saved}
          close={close}
        />
      );
    case "transfer":
      return (
        <ScheduleTransfer
          api={binding.api}
          document={selection.document}
          projectId={selection.projectId}
        />
      );
    case "storage":
      return (
        <ScrollView style={styles.pane} contentContainerStyle={styles.content}>
          <ScheduleStorage
            api={binding.api}
            hostId={selection.hostId}
            projectId={selection.projectId}
          />
        </ScrollView>
      );
  }
}
