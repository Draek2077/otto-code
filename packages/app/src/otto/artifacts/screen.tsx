import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { ScrollView, Text, View, type LayoutChangeEvent } from "react-native";
import { FeatureSplit } from "../ui/feature-split";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import ArrowLeft from "lucide-react-native/icons/arrow-left";
import FileCode from "lucide-react-native/icons/file-code";
import Plus from "lucide-react-native/icons/plus";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import Star from "lucide-react-native/icons/star";
import type {
  PluginScreenProps,
  PluginSurfaceProps,
  PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { screenProjectId } from "../sidebar/screen-context";
import { useQueryClient } from "@tanstack/react-query";
import {
  listArtifacts,
  aggregateArtifacts,
  filterArtifacts,
  type ArtifactScope,
  type ArtifactSummary,
} from "@getpaseo/plugin/otto/artifacts";
import { useFetchQuery } from "@/data/query";
import { SearchField } from "@/components/ui/search-field";
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control";
import { useHostFeature } from "@/runtime/host-features";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppVisible } from "@/hooks/use-app-visible";
import { useIsCompactFormFactor } from "@/constants/layout";
import { ArtifactDetail, artifactDocumentKey } from "./detail";
import { ArtifactCreate } from "./create";
import { ArtifactDefaults, ArtifactProjectStorage } from "./settings";
import { styles } from "./styles";
import { ArtifactRouteDestination } from "./route-destination"; // OTTO(schedules): exact, origin-bound result links.
import { artifactWorkspaceSelection } from "./workspace-selection";
import {
  FeatureScopeSelect,
  FeatureListRow,
  FeatureEmptyState,
  featureBrowserStyles as browser,
} from "../ui/feature-browser";
type Navigation = PluginSurfaceProps["navigation"];
interface LibraryProps {
  hostId: string;
  draftSurface: string;
  projectPicker?: Parameters<typeof FeatureScopeSelect>[0];
  scope: ArtifactScope | null;
  active: boolean;
  navigation: Navigation;
}
function useArtifactProjects(hostId: string, active: boolean) {
  const paseo = usePaseo();
  return useFetchQuery({
    dataShape: "value",
    staleTimeMs: 1000,
    queryKey: ["ottoArtifacts", hostId, "projects"],
    enabled: active,
    retry: false,
    queryFn: () => paseo.projects.list(),
  });
}
function LibraryItem({
  item,
  projectLabel,
  selected,
  open,
}: {
  item: ArtifactSummary;
  projectLabel?: string;
  selected: boolean;
  open(item: ArtifactSummary): void;
}) {
  const select = useCallback(() => open(item), [open, item]);
  return (
    <FeatureListRow
      testID={"artifact-card-" + item.id}
      label={item.name}
      description={[item.status, item.location, projectLabel, item.error || item.description]
        .filter(Boolean)
        .join(" · ")}
      icon={item.starred ? Star : FileCode}
      accessibilityLabel={"Open artifact " + item.name}
      selected={selected}
      onPress={select}
    />
  );
}
const PAGE_SIZE = 100;
type StatusFilter = "all" | ArtifactSummary["status"];
const statusOptions: SegmentedControlOption<StatusFilter>[] = [
  { value: "all", label: "All", testID: "artifacts-filter-all" },
  { value: "ready", label: "Generated", testID: "artifacts-filter-ready" },
  { value: "generating", label: "In progress", testID: "artifacts-filter-generating" },
  { value: "error", label: "Failed", testID: "artifacts-filter-error" },
];
const emptyTitles = {
  all: "No artifacts yet",
  ready: "No generated artifacts",
  generating: "No in progress artifacts",
  error: "No failed artifacts",
};
interface LibraryFilters {
  query: string;
  status: StatusFilter;
}
function libraryScopeKey(hostId: string, scope: ArtifactScope | null) {
  return ["ottoArtifacts", hostId, "library", scope?.target.kind, scope?.target.id];
}
function libraryPageKey(
  hostId: string,
  scope: ArtifactScope | null,
  filters: LibraryFilters,
  offset: number,
) {
  return [...libraryScopeKey(hostId, scope), filters, offset];
}
function useLibrary(props: LibraryProps, filters: LibraryFilters, offset: number) {
  const list = useRpc(listArtifacts),
    aggregate = useRpc(aggregateArtifacts),
    filter = useRpc(filterArtifacts);
  const queryKey = useMemo(
    () => libraryPageKey(props.hostId, props.scope, filters, offset),
    [props.hostId, props.scope, filters, offset],
  );
  const library = useFetchQuery({
    dataShape: "value",
    staleTimeMs: 2000,
    queryKey,
    enabled: props.active,
    retry: false,
    refetchInterval: props.active ? 10000 : false,
    queryFn: async () => {
      const { query, status } = filters;
      let result;
      if (status !== "all") {
        const target = props.scope ? { scope: props.scope } : { hostId: props.hostId };
        result = await filter({ ...target, query, status, offset });
      } else {
        result = props.scope
          ? await list({ scope: props.scope, query, offset })
          : await aggregate({ hostId: props.hostId, query, offset });
      }
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    },
  });
  return { library, queryKey };
}
function sameArtifact(a: ArtifactSummary, b: ArtifactSummary) {
  return a.projectId === b.projectId && a.location === b.location && a.id === b.id;
}
function ArtifactList({
  library,
  filters,
  projectNames,
  selected,
  setSelected,
}: {
  library: ReturnType<typeof useLibrary>["library"];
  filters: LibraryFilters;
  projectNames: ReadonlyMap<string, string>;
  selected: ArtifactSummary | null;
  setSelected(item: ArtifactSummary): void;
  offset: number;
  previous(): void;
  next(): void;
}) {
  const page = library.data;
  return (
    <View style={styles.results}>
      {library.error ? <Alert variant="error" description={library.error.message} /> : null}
      {!page && !library.error ? <Text style={styles.muted}>Loading Artifacts...</Text> : null}
      {page?.diagnostics.map((message) => (
        <Alert key={message} variant="warning" description={message} />
      ))}
      {page?.items.map((item) => {
        const current = selected && sameArtifact(item, selected) ? selected : null;
        // A filtered page can arrive before the selected document finishes reloading.
        const showSelected =
          current && (filters.status === "all" || current.status === filters.status);
        return (
          <LibraryItem
            key={JSON.stringify([item.projectId, item.location, item.id])}
            item={showSelected ? current : item}
            projectLabel={projectNames.get(item.projectId)}
            selected={!!current}
            open={setSelected}
          />
        );
      })}
    </View>
  );
}
function ArtifactPages({
  library,
  offset,
  previous,
  next,
}: {
  library: ReturnType<typeof useLibrary>["library"];
  offset: number;
  previous(): void;
  next(): void;
}) {
  const page = library.data;
  const hasResults = page && page.items.length > 0 && offset < page.total;
  const paged = offset > 0 || (page && page.total > PAGE_SIZE);
  if (!hasResults && offset === 0) return null;
  return (
    <View style={styles.pageCount} testID="artifact-pages">
      {paged ? (
        <Button
          variant="ghost"
          size="sm"
          leftIcon={ChevronLeft}
          accessibilityLabel="Previous results"
          disabled={offset === 0}
          onPress={previous}
        />
      ) : null}
      {hasResults ? (
        <Text
          style={styles.muted}
        >{`${offset + 1}–${Math.min(offset + page.items.length, page.total)} of ${page.total}`}</Text>
      ) : null}
      {paged ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={!hasResults || offset + PAGE_SIZE >= page.total}
          leftIcon={ChevronRight}
          accessibilityLabel="Next results"
          onPress={next}
        />
      ) : null}
    </View>
  );
}

function ArtifactLibrary(props: LibraryProps) {
  // Keep search and status across project changes. Selection, drafts and page
  // position still belong to the keyed scope below.
  const [filters, setFilters] = useState<LibraryFilters>({ query: "", status: "all" });
  // COMPAT(ottoArtifactStatusFilter): added on Paseo v0.12.0. Remove after
  // 2027-06-16 once all supported Artifacts hosts filter before pagination.
  const canFilter = useHostFeature(props.hostId, "ottoArtifactStatusFilter");
  if (!canFilter && filters.status !== "all") setFilters({ ...filters, status: "all" });
  return (
    <ScopedLibrary
      key={props.scope?.target.id}
      {...props}
      filters={filters}
      setFilters={setFilters}
      canFilter={canFilter}
    />
  );
}

function ScopedLibrary(
  props: LibraryProps & {
    filters: LibraryFilters;
    setFilters(filters: LibraryFilters): void;
    canFilter: boolean;
  },
) {
  const { filters, setFilters } = props;
  const { query, status } = filters;
  const cache = useQueryClient();
  const projects = useArtifactProjects(props.hostId, props.active);
  const projectNames = useMemo(
    () =>
      new Map(
        (projects.data?.projects ?? []).map((project) => [
          project.projectId,
          project.projectDisplayName,
        ]),
      ),
    [projects.data],
  );
  const [position, setPage] = useState({ filters, offset: 0 }),
    [selected, setSelected] = useState<ArtifactSummary | null>(null),
    [creating, setCreating] = useState(false);
  const compact = useIsCompactFormFactor();
  const [narrow, setNarrow] = useState(false);
  const measure = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    if (layout.width > 0 && layout.height > 0) setNarrow(layout.width < 720);
  }, []);
  // A page belongs to one filter selection, including when the host loses
  // status support. Changing filters keeps the open editor and restarts at zero.
  const offset = position.filters === filters ? position.offset : 0;
  const { library, queryKey } = useLibrary(props, filters, offset);
  const changeQuery = useCallback(
    (value: string) => {
      setFilters({ query: value, status });
    },
    [setFilters, status],
  );
  const changeStatus = useCallback(
    (value: StatusFilter) => {
      setFilters({ query, status: value });
    },
    [setFilters, query],
  );
  const openArtifact = useCallback((item: ArtifactSummary) => {
    setCreating(false);
    setSelected(item);
  }, []);
  const openCreate = useCallback(() => setCreating(true), []),
    closeCreate = useCallback(() => setCreating(false), []);
  const { refetch } = library;
  const listed = selected && library.data?.items.find((item) => sameArtifact(item, selected));
  const clearInactivePages = useCallback(() => {
    cache.removeQueries({
      queryKey: libraryScopeKey(props.hostId, props.scope),
      predicate: (entry) => entry.getObserversCount() === 0,
    });
  }, [cache, props.hostId, props.scope]);
  const observed = useCallback(
    (summary: ArtifactSummary) => {
      if (!selected || !sameArtifact(selected, summary) || selected.revision === summary.revision)
        return;
      setSelected((current) => (current && sameArtifact(current, summary) ? summary : current));
      if (selected.status !== summary.status) {
        clearInactivePages();
        if (status === selected.status || status === summary.status) {
          // Only the host knows the new page membership and count. Reset also
          // cancels an in-flight first read that invalidation would reuse.
          void cache.resetQueries({ queryKey, exact: true });
          return;
        }
      }
      // Keep the card current after deselection. Never replace a different
      // revision that a concurrent library read has already published.
      cache.setQueryData<typeof library.data>(queryKey, (page) => {
        const row = page?.items.find((item) => sameArtifact(item, summary));
        if (!page || row?.revision !== selected.revision) return undefined;
        return { ...page, items: page.items.map((item) => (item === row ? summary : item)) };
      });
    },
    [cache, clearInactivePages, queryKey, selected, status],
  );
  const close = useCallback(() => setSelected(null), []);
  const refresh = useCallback(() => {
    clearInactivePages();
    void refetch();
  }, [clearInactivePages, refetch]);
  const created = useCallback(
    (item: ArtifactSummary) => {
      setCreating(false);
      setSelected(item);
      refresh();
    },
    [refresh],
  );
  const total = library.data?.total;
  const previous = useCallback(() => {
    if (total !== undefined && offset >= total) {
      // A refresh can remove entire pages while the old totals are still cached.
      const last = Math.max(0, Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE);
      cache.removeQueries({
        queryKey: libraryPageKey(props.hostId, props.scope, filters, last),
        exact: true,
        type: "inactive",
      });
      setPage({ filters, offset: last });
      return;
    }
    setPage({ filters, offset: Math.max(0, offset - PAGE_SIZE) });
  }, [cache, filters, offset, props.hostId, props.scope, total]);
  const next = useCallback(
    () => setPage({ filters, offset: offset + PAGE_SIZE }),
    [filters, offset],
  );
  const reference = useMemo(
    () =>
      selected
        ? {
            scope: {
              hostId: props.hostId,
              target: { kind: "project" as const, id: selected.projectId },
            },
            id: selected.id,
            location: selected.location,
          }
        : null,
    [props.hostId, selected],
  );
  const refreshAll = useCallback(() => {
    refresh();
    if (reference && props.active)
      void cache.refetchQueries({
        queryKey: artifactDocumentKey(reference),
        exact: true,
        type: "active",
      });
  }, [cache, reference, props.active, refresh]);
  const listOptions = useMemo(
    () => ({
      library,
      filters,
      projectNames,
      selected,
      setSelected: openArtifact,
      offset,
      previous,
      next,
    }),
    [library, filters, projectNames, selected, openArtifact, offset, previous, next],
  );
  const detail = (
    <>
      {creating && props.scope ? (
        <ArtifactCreate
          scope={props.scope}
          active={props.active}
          created={created}
          close={closeCreate}
        />
      ) : null}
      {reference && !creating ? (
        <ArtifactDetail
          key={JSON.stringify(reference)}
          reference={reference}
          listedRevision={listed?.revision}
          onSummary={observed}
          draftSurface={props.draftSurface}
          projectLabel={selected ? projectNames.get(selected.projectId) : undefined}
          active={props.active}
          changed={refresh}
          closed={close}
          navigation={props.navigation}
        />
      ) : null}
    </>
  );
  return (
    <View style={styles.page} testID="otto-artifacts-page" onLayout={measure}>
      <LibraryLayout
        compact={compact || narrow}
        showDetail={creating || !!reference}
        creating={creating}
        close={creating ? closeCreate : close}
        canCreate={Boolean(props.scope)}
        openCreate={openCreate}
        projectPicker={props.projectPicker}
        canFilter={props.canFilter}
        status={status}
        changeStatus={changeStatus}
        query={query}
        changeQuery={changeQuery}
        refreshAll={refreshAll}
        list={listOptions}
      >
        {detail}
      </LibraryLayout>
    </View>
  );
}

interface LibraryLayoutProps {
  compact: boolean;
  showDetail: boolean;
  creating: boolean;
  close(): void;
  openCreate(): void;
  canCreate: boolean;
  projectPicker?: Parameters<typeof FeatureScopeSelect>[0];
  canFilter: boolean;
  status: StatusFilter;
  changeStatus(status: StatusFilter): void;
  query: string;
  changeQuery(value: string): void;
  refreshAll(): void;
  list: Parameters<typeof ArtifactList>[0];
  children: ReactNode;
}

function ArtifactHint({
  list,
  canCreate,
  inline = false,
}: Pick<LibraryLayoutProps, "list" | "canCreate"> & { inline?: boolean }) {
  const { library, filters } = list;
  const page = library.data;
  if (!page || library.error) return null;
  if (page.items.length > 0)
    return inline ? null : (
      <FeatureEmptyState
        icon={FileCode}
        title="Select an artifact"
        description="Preview a report, update its data or regenerate its design."
      />
    );
  const emptyTitle = filters.query ? "No matching artifacts" : emptyTitles[filters.status];
  let emptyHint = canCreate
    ? "Create a report, dashboard or interactive tool for this project."
    : "Choose a project to create a report, dashboard or interactive tool.";
  if (filters.query || filters.status !== "all")
    emptyHint = "Try a different search or status filter.";
  if (page.total) emptyHint = "Go back to the previous results.";
  return (
    <FeatureEmptyState
      icon={FileCode}
      title={page.total > 0 ? "No artifacts on this page" : emptyTitle}
      description={emptyHint}
    />
  );
}

function LibraryLayout(props: LibraryLayoutProps) {
  const drillDown = props.compact && props.showDetail;
  return (
    <>
      <View style={browser.toolbar}>
        {drillDown ? (
          <Button variant="ghost" size="sm" leftIcon={ArrowLeft} onPress={props.close}>
            Back to artifacts
          </Button>
        ) : (
          <>
            {props.projectPicker ? <FeatureScopeSelect {...props.projectPicker} /> : null}
            {props.canFilter ? (
              <SegmentedControl
                size="sm"
                testID="artifacts-status-filter"
                options={statusOptions}
                value={props.status}
                onValueChange={props.changeStatus}
                style={styles.statusFilter}
              />
            ) : (
              <Text style={styles.muted}>Update the host to filter artifacts by status.</Text>
            )}
          </>
        )}
        <View style={browser.push}>
          {props.showDetail && !drillDown ? (
            <Button variant="ghost" size="sm" onPress={props.close}>
              Close selection
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            leftIcon={RefreshCw}
            accessibilityLabel="Refresh artifacts"
            onPress={props.refreshAll}
          />
          {!drillDown && !props.creating ? (
            <Button
              variant="default"
              size="sm"
              leftIcon={Plus}
              disabled={!props.canCreate}
              onPress={props.openCreate}
            >
              New artifact
            </Button>
          ) : null}
        </View>
      </View>
      <FeatureSplit
        name="artifacts"
        listVisible={!drillDown}
        detailVisible={!props.compact || props.showDetail}
      >
        <View style={browser.fill}>
          <View style={styles.search}>
            <SearchField
              fullWidth
              size="sm"
              value={props.query}
              onChangeText={props.changeQuery}
              accessibilityLabel="Search artifacts"
              placeholder="Search artifacts"
              clearAccessibilityLabel="Clear search"
            />
          </View>
          <ArtifactPages {...props.list} />
          <ScrollView
            style={browser.fill}
            testID="artifact-library-list"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={browser.listBody}
          >
            <ArtifactList {...props.list} />
            {props.compact || props.showDetail ? (
              <ArtifactHint list={props.list} canCreate={props.canCreate} inline />
            ) : null}
          </ScrollView>
        </View>
        {props.showDetail ? (
          <View style={browser.fill}>{props.children}</View>
        ) : (
          <View style={browser.fill}>
            {!props.compact ? <ArtifactHint list={props.list} canCreate={props.canCreate} /> : null}
          </View>
        )}
      </FeatureSplit>
    </>
  );
}

function ProjectDirectory({
  hostId,
  initialProjectId = "",
  active,
  settings = false,
  navigation,
}: {
  hostId: string;
  initialProjectId?: string;
  active: boolean;
  settings?: boolean;
  navigation: Navigation;
}) {
  const [projectId, setProjectId] = useState(initialProjectId);
  const projects = useArtifactProjects(hostId, active);
  const options = useMemo(
    () => [
      { value: "", label: settings ? "Choose a project" : "All projects" },
      ...(projects.data?.projects ?? []).map((project) => ({
        value: project.projectId,
        label: project.projectDisplayName,
      })),
    ],
    [projects.data, settings],
  );
  const scope = useMemo<ArtifactScope | null>(
    () => (projectId ? { hostId, target: { kind: "project", id: projectId } } : null),
    [hostId, projectId],
  );
  const picker = useMemo(
    () => ({ label: "Project", value: projectId, options, onChange: setProjectId }),
    [projectId, options],
  );
  return (
    <View style={styles.page}>
      {projects.error ? (
        <Alert variant="error" description="Projects could not be loaded from the selected host." />
      ) : null}
      {settings ? (
        <View style={styles.toolbar}>
          <ArtifactDefaults hostId={hostId} active={active} />
          <FeatureScopeSelect {...picker} />
          {scope ? <ProjectStorageSettings scope={scope} active={active} /> : null}
        </View>
      ) : (
        <ArtifactLibrary
          key={hostId}
          draftSurface="library"
          hostId={hostId}
          scope={scope}
          active={active}
          navigation={navigation}
          projectPicker={picker}
        />
      )}
    </View>
  );
}
export function ProjectStorageSettings({
  scope,
  active,
}: {
  scope: ArtifactScope;
  active: boolean;
}) {
  return (
    <View style={styles.settings}>
      <ArtifactProjectStorage scope={scope} active={active} />
    </View>
  );
}
export function ArtifactsScreen(props: PluginScreenProps) {
  const retained = useRetainedPanelActive(),
    visible = useAppVisible();
  // OTTO(schedules): URL parameters retain the actual result identity across reloads.
  if (props.params.artifactRef)
    return (
      <ArtifactRouteDestination
        key={props.params.artifactRef}
        props={props}
        encoded={props.params.artifactRef}
        active={retained && visible && props.active === true}
      />
    );
  const projectId = screenProjectId(props);
  return (
    <ProjectDirectory
      key={JSON.stringify([props.host.id, projectId])}
      initialProjectId={projectId}
      hostId={props.host.id}
      active={retained && visible && props.active === true}
      navigation={props.navigation}
    />
  );
}
export function ArtifactsWorkspace(props: PluginWorkspacePanelProps) {
  useSyncExternalStore(
    artifactWorkspaceSelection.subscribe,
    artifactWorkspaceSelection.getSnapshot,
  );
  const reference = artifactWorkspaceSelection.read(props.host.id, props.workspaceId);
  const [revision, setRevision] = useState(0);
  const changed = useCallback(() => setRevision((value) => value + 1), []);
  const closed = useCallback(
    () => artifactWorkspaceSelection.clear(props.host.id, props.workspaceId),
    [props.host.id, props.workspaceId],
  );
  const retained = useRetainedPanelActive(),
    visible = useAppVisible();
  const scope = useMemo<ArtifactScope>(
    () => ({ hostId: props.host.id, target: { kind: "workspace", id: props.workspaceId } }),
    [props.host.id, props.workspaceId],
  );
  if (reference)
    return (
      <View style={styles.page}>
        <ArtifactDetail
          key={`${JSON.stringify(reference)}:${revision}`}
          reference={reference}
          draftSurface={`workspace:${props.workspaceId}`}
          active={retained && visible}
          navigation={props.navigation}
          changed={changed}
          closed={closed}
        />
      </View>
    );
  return (
    <ArtifactLibrary
      key={JSON.stringify([props.host.id, props.workspaceId])}
      hostId={props.host.id}
      draftSurface={`workspace:${props.workspaceId}`}
      scope={scope}
      active={retained && visible}
      navigation={props.navigation}
    />
  );
}
export function ArtifactsSettings(props: PluginSurfaceProps) {
  const retained = useRetainedPanelActive(),
    visible = useAppVisible();
  return (
    <ProjectDirectory
      key={props.host.id}
      hostId={props.host.id}
      active={retained && visible && props.active === true}
      settings
      navigation={props.navigation}
    />
  );
}
