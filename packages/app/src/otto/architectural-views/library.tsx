import { lazy, type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { ScrollView, Text, View, type LayoutChangeEvent } from "react-native";
import { withUnistyles } from "react-native-unistyles";
import Plus from "lucide-react-native/icons/plus";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import Network from "lucide-react-native/icons/network";
import FilePen from "lucide-react-native/icons/file-pen";
import X from "lucide-react-native/icons/x";
import { useQueryClient } from "@tanstack/react-query";
import type { ViewDraft, ViewScope, ViewSummary } from "@getpaseo/plugin/otto/architectural-views";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { Alert } from "@/components/ui/alert";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { useIsCompactFormFactor } from "@/constants/layout";
import { FeatureEmptyState, FeatureListRow, featureBrowserStyles } from "../ui/feature-browser";
import { FeatureSplit } from "../ui/feature-split";
import { useViewLibrary } from "./data";
import { ViewChangeLease } from "./changes";
import type { ViewTarget } from "./reader";
const ViewDetail = lazy(async () => ({ default: (await import("./reader")).ViewDetail }));
const CreateView = lazy(async () => ({ default: (await import("./create")).CreateView }));
import type { ViewDestination } from "./navigation";
import { recoverableViewDrafts } from "./drafts";
import { styles } from "./styles";
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const RefreshIcon = withUnistyles(RefreshCw);
const ClearIcon = withUnistyles(X);

export function LibraryMessage({ title, hint }: { title: string; hint: string }) {
  return <FeatureEmptyState icon={Network} title={title} description={hint} />;
}
function targetFor(item: ViewDraft | ViewSummary): ViewTarget {
  return {
    identity: { viewId: item.viewId, origin: item.origin },
    selection: "draftId" in item ? { kind: "draft", draftId: item.draftId } : { kind: "published" },
  };
}
function LibraryRow({
  item,
  selected,
  select,
}: {
  item: ViewDraft | ViewSummary;
  selected: boolean;
  select(target: ViewTarget): void;
}) {
  const press = useCallback(() => select(targetFor(item)), [select, item]);
  const draft = "draftId" in item;
  const location = item.origin.location === "repository" ? "Repository" : "Host";
  const kind = item.diagramType[0]!.toUpperCase() + item.diagramType.slice(1);
  let source: string | null = null;
  if (item.sourceStatus === "stale") source = "Knowledge changed";
  else if (item.sourceStatus !== "current") source = "Source status unknown";
  const description = [source, kind, draft ? "Draft" : "Published", location]
    .filter(Boolean)
    .join(" · ");
  return (
    <FeatureListRow
      icon={draft ? FilePen : Network}
      label={item.title}
      description={description}
      selected={selected}
      onPress={press}
    />
  );
}
function LibraryToolbar({
  leading,
  reference,
  compact,
  creating,
  detailOpen,
  active,
  refreshing,
  clearReference,
  refresh,
  create,
  close,
}: {
  leading?: ReactNode;
  reference?: ViewDestination["reference"];
  compact: boolean;
  creating: boolean;
  detailOpen: boolean;
  active: boolean;
  refreshing: boolean;
  clearReference(): void;
  refresh(): void;
  create(): void;
  close(): void;
}) {
  return (
    <View style={featureBrowserStyles.toolbar}>
      {compact && detailOpen ? (
        <Button size="sm" variant="ghost" onPress={close} leftIcon={ChevronLeft}>
          Views
        </Button>
      ) : null}
      {leading ? <View style={styles.scope}>{leading}</View> : null}
      {reference && !(compact && detailOpen) ? (
        <View style={styles.reference}>
          <Text style={styles.filterLabel} numberOfLines={1}>{`Linked to ${reference.id}`}</Text>
          <ToolbarButton label="Clear source filter" compact onPress={clearReference}>
            <ClearIcon size={ICON_SIZE.sm} uniProps={muted} />
          </ToolbarButton>
        </View>
      ) : null}
      {!compact || !detailOpen ? (
        <View style={featureBrowserStyles.push}>
          <ToolbarButton
            label="Refresh"
            compact={compact}
            onPress={refresh}
            disabled={!active || refreshing}
          >
            <RefreshIcon size={ICON_SIZE.sm} uniProps={muted} />
          </ToolbarButton>
          {!creating ? (
            <Button size="sm" leftIcon={Plus} onPress={create} disabled={!active}>
              New View
            </Button>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function libraryIsEmpty(library: ReturnType<typeof useViewLibrary>) {
  const { data, error } = library;
  return !!data && !error && !data.diagnostics.length && !data.views.length && !data.drafts.length;
}

export function ViewLibrary({
  scope,
  active,
  workspaceId,
  workspaces,
  destination,
  leading,
}: {
  scope: ViewScope;
  active: boolean;
  workspaceId: string;
  workspaces: { value: string; label: string }[];
  destination?: ViewDestination;
  leading?: ReactNode;
}) {
  const cache = useQueryClient();
  const [narrow, setNarrow] = useState(false);
  const compact = useIsCompactFormFactor() || narrow;
  const measure = useCallback((event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    // Even a desktop window can leave a small pane beside other workspace tools.
    // Reserve the list minimum (216) and 384 for a usable detail column.
    if (width > 0) setNarrow(width < 600);
  }, []);
  const [selected, setSelected] = useState<ViewTarget | null>(
    destination?.identity
      ? {
          identity: destination.identity,
          selection: destination.selection ?? { kind: "published" },
        }
      : null,
  );
  const [creating, setCreating] = useState(false),
    [query, setQuery] = useState(""),
    [pages, setPages] = useState<number[]>([]);
  // The server can end a page early to keep its metadata response bounded.
  const offset = pages.at(-1) ?? 0;
  const [reference, setReference] = useState(destination?.reference);
  useEffect(() => {
    setReference(destination?.reference);
    setPages([]);
    if (!destination) return;
    setSelected(
      destination.identity
        ? {
            identity: destination.identity,
            selection: destination.selection ?? { kind: "published" },
          }
        : null,
    );
    setCreating(false);
  }, [destination]);
  const library = useViewLibrary(scope, active, reference, offset, query);
  const select = useCallback((target: ViewTarget) => {
    setCreating(false);
    setSelected(target);
  }, []);
  const close = useCallback(() => {
    setCreating(false);
    setSelected(null);
  }, []);
  const create = useCallback(() => {
    setCreating(true);
    setSelected(null);
  }, []);
  const created = useCallback(
    (draft: ViewDraft) => {
      setCreating(false);
      setSelected(targetFor(draft));
      void cache.invalidateQueries({ queryKey: ["ottoViews", scope.hostId] });
    },
    [cache, scope.hostId],
  );
  const refresh = useCallback(() => {
    void cache.invalidateQueries({ queryKey: ["ottoViews", scope.hostId] });
  }, [cache, scope.hostId]);
  const search = useCallback((value: string) => {
    setQuery(value);
    setPages([]);
  }, []);
  const clearReference = useCallback(() => {
    setReference(undefined);
    setPages([]);
  }, []);
  const previous = useCallback(() => setPages((values) => values.slice(0, -1)), []);
  const next = useCallback(() => {
    const page = library.data?.nextOffset;
    if (page) setPages((values) => (values.at(-1) === page ? values : [...values, page]));
  }, [library.data]);
  const items = useMemo(
    () => [...(library.data?.views ?? []), ...(library.data?.drafts ?? [])],
    [library.data],
  );
  const recovery = recoverableViewDrafts(cache, scope.hostId, library.data?.origins ?? []).filter(
    (draft) =>
      !library.data?.drafts.some(
        (saved) =>
          saved.draftId === draft.draftId && saved.origin.storeKey === draft.origin.storeKey,
      ),
  );
  const rows = (
    <LibraryResults
      library={library}
      items={items}
      query={query}
      search={search}
      recovery={recovery}
      selected={selected}
      select={select}
      offset={offset}
      previous={previous}
      next={next}
    />
  );
  const detail = (
    <LibraryDetail
      creating={creating}
      scope={scope}
      reference={reference}
      active={active}
      created={created}
      close={close}
      selected={selected}
      workspaceId={workspaceId}
      workspaces={workspaces}
      select={select}
    />
  );
  const detailOpen = !!selected || creating;
  const empty = !query && !offset && !recovery.length && libraryIsEmpty(library);
  return (
    <View style={styles.page} testID="architectural-view-library" onLayout={measure}>
      <LibraryToolbar
        leading={leading}
        reference={reference}
        compact={compact}
        creating={creating}
        detailOpen={detailOpen}
        active={active}
        refreshing={library.isFetching}
        clearReference={clearReference}
        refresh={refresh}
        create={create}
        close={close}
      />
      {library.data?.origins.map((origin) => (
        <ViewChangeLease
          key={origin.storeKey}
          hostId={scope.hostId}
          projectId={library.data.projectId}
          origin={origin}
          active={active}
        />
      ))}
      {empty && !detailOpen ? (
        <EmptyLibrary linked={!!reference} />
      ) : (
        <FeatureSplit
          name="architecture"
          listVisible={!empty && (!compact || !detailOpen)}
          detailVisible={!compact || detailOpen}
        >
          {rows}
          {detail}
        </FeatureSplit>
      )}
    </View>
  );
}

function EmptyLibrary({ linked }: { linked: boolean }) {
  return (
    <LibraryMessage
      title={linked ? "No linked Views" : "No Views yet"}
      hint={
        linked
          ? "Create a draft from this Knowledge source or clear the filter to see the whole project."
          : "Choose New View to turn project Knowledge into a diagram."
      }
    />
  );
}
function LibraryResults({
  library,
  items,
  query,
  search,
  recovery,
  selected,
  select,
  offset,
  previous,
  next,
}: {
  library: ReturnType<typeof useViewLibrary>;
  items: Array<ViewDraft | ViewSummary>;
  query: string;
  search(value: string): void;
  recovery: ViewDraft[];
  selected: ViewTarget | null;
  select(target: ViewTarget): void;
  offset: number;
  previous(): void;
  next(): void;
}) {
  const { data } = library;
  const paginated = offset > 0 || !!data?.nextOffset;
  const drafts = data?.drafts.length ?? 0;
  return (
    <View style={featureBrowserStyles.fill} testID="architectural-view-list">
      <View style={styles.search}>
        <SearchField
          value={query}
          onChangeText={search}
          placeholder="Search Views"
          clearAccessibilityLabel="Clear View search"
          fullWidth
          clearOnEscape
          focusOnClear
          size="sm"
        />
        {data && items.length ? (
          <Text style={styles.summary}>
            {`${paginated ? "This page · " : ""}${data.views.length} published · ${drafts} ${drafts === 1 ? "draft" : "drafts"}`}
          </Text>
        ) : null}
      </View>
      <ScrollView
        style={featureBrowserStyles.fill}
        contentContainerStyle={styles.libraryContent}
        keyboardShouldPersistTaps="handled"
      >
        {library.error ? <Alert variant="error" description={library.error.message} /> : null}
        {!library.data && !library.error ? (
          <LoadingSpinner color={styles.spinner.color} accessibilityLabel="Loading Views" />
        ) : null}
        {library.data?.diagnostics.map((issue) => (
          <Alert
            key={`${issue.origin.storeKey}/${issue.viewId}`}
            variant="warning"
            description={`${issue.viewId}: ${issue.message}`}
          />
        ))}
        {recovery.length ? (
          <Text style={styles.muted}>Retained local drafts (copy or recover your edits)</Text>
        ) : null}
        {recovery.map((item) => (
          <LibraryRow
            key={`recovery/${item.origin.storeKey}/${item.draftId}`}
            item={item}
            selected={false}
            select={select}
          />
        ))}
        {items.map((item) => (
          <LibraryRow
            key={JSON.stringify(targetFor(item))}
            item={item}
            selected={!!selected && JSON.stringify(selected) === JSON.stringify(targetFor(item))}
            select={select}
          />
        ))}
        {library.data && !items.length ? (
          <Text style={styles.muted}>No Views match this selection.</Text>
        ) : null}
        {library.data?.diagnosticsOmitted ? (
          <Text
            style={styles.muted}
          >{`${library.data.diagnosticsOmitted} additional diagnostics remain on the owning host.`}</Text>
        ) : null}
      </ScrollView>
      {paginated ? (
        <View style={styles.pagination}>
          <Button variant="ghost" size="sm" onPress={previous} disabled={!offset}>
            Previous
          </Button>
          <Button variant="ghost" size="sm" onPress={next} disabled={!data?.nextOffset}>
            Next
          </Button>
        </View>
      ) : null}
    </View>
  );
}
function LibraryDetail({
  creating,
  scope,
  reference,
  active,
  created,
  close,
  selected,
  workspaceId,
  workspaces,
  select,
}: {
  creating: boolean;
  scope: ViewScope;
  reference?: ViewDestination["reference"];
  active: boolean;
  created(draft: ViewDraft): void;
  close(): void;
  selected: ViewTarget | null;
  workspaceId: string;
  workspaces: { value: string; label: string }[];
  select(target: ViewTarget): void;
}) {
  if (creating)
    return (
      <CreateView
        scope={scope}
        reference={reference}
        active={active}
        created={created}
        close={close}
      />
    );
  if (selected)
    return (
      <ViewDetail
        key={JSON.stringify(selected)}
        scope={scope}
        target={selected}
        active={active}
        workspaceId={workspaceId}
        workspaces={workspaces}
        select={select}
        closed={close}
      />
    );
  return (
    <LibraryMessage
      title="Select a View"
      hint="Choose a diagram to explore it or open a draft to continue editing."
    />
  );
}
