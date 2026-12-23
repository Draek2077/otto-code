import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import BookOpen from "lucide-react-native/icons/book-open";
import Bookmark from "lucide-react-native/icons/bookmark";
import Compass from "lucide-react-native/icons/compass";
import Lightbulb from "lucide-react-native/icons/lightbulb";
import FolderKanban from "lucide-react-native/icons/folder-kanban";
import ListChecks from "lucide-react-native/icons/list-checks";
import Network from "lucide-react-native/icons/network";
import ShieldCheck from "lucide-react-native/icons/shield-check";
import type { LucideIcon } from "lucide-react-native";
import type { KnowledgeCatalog } from "@getpaseo/plugin/otto/project-knowledge";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { KnowledgeSelection } from "./document";
import { KnowledgeIcon } from "./chrome";

type Summary = KnowledgeCatalog["records"][number];
const icons: Record<Summary["kind"], LucideIcon> = {
  decision: Compass,
  constraint: ShieldCheck,
  requirement: ListChecks,
  finding: Lightbulb,
  project: FolderKanban,
  architecture: Network,
  reference: Bookmark,
};

function Entry({
  title,
  type,
  icon,
  selected,
  open,
  testID,
  disabled,
}: {
  title: string;
  type: string;
  icon: LucideIcon;
  selected: boolean;
  open(): void;
  testID: string;
  disabled: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const state = useMemo(() => ({ selected, disabled }), [selected, disabled]);
  const enter = useCallback(() => setHovered(true), []);
  const leave = useCallback(() => setHovered(false), []);
  return (
    <View testID={testID} onPointerEnter={enter} onPointerLeave={leave}>
      <Tooltip enabledOnDesktop enabledOnMobile={false} delayDuration={350}>
        <TooltipTrigger
          accessibilityRole="button"
          accessibilityLabel={`Open ${title}`}
          accessibilityHint={type}
          accessibilityState={state}
          disabled={disabled}
          onPress={open}
          style={[s.item, hovered && !disabled && s.hover, selected && s.selected]}
        >
          <KnowledgeIcon icon={icon} />
          <Text style={s.title} numberOfLines={2}>
            {title}
          </Text>
        </TooltipTrigger>
        <TooltipContent side="right" align="center">
          <Text style={s.tooltip}>{`Type: ${type}`}</Text>
        </TooltipContent>
      </Tooltip>
    </View>
  );
}

interface Navigation {
  selection: KnowledgeSelection | null;
  onSelect(selection: KnowledgeSelection): void;
  disabled: boolean;
}

function PageRow({ page, selection, onSelect, disabled }: Navigation & { page: Summary }) {
  const open = useCallback(
    () => onSelect({ type: "page", id: page.id, kind: page.kind }),
    [onSelect, page.id, page.kind],
  );
  return (
    <Entry
      title={page.title}
      type={page.kind}
      icon={icons[page.kind]}
      open={open}
      selected={
        selection?.type === "page" && selection.kind === page.kind && selection.id === page.id
      }
      testID={`knowledge-record-${page.id}`}
      disabled={disabled}
    />
  );
}
function RootRow({
  slug,
  selection,
  onSelect,
  disabled,
}: Navigation & {
  slug: KnowledgeCatalog["roots"][number]["slug"];
}) {
  const open = useCallback(() => onSelect({ type: "root", slug }), [slug, onSelect]);
  return (
    <Entry
      title={slug[0].toUpperCase() + slug.slice(1)}
      type="Project map"
      icon={BookOpen}
      open={open}
      selected={selection?.type === "root" && selection.slug === slug}
      testID={`knowledge-root-${slug}`}
      disabled={disabled}
    />
  );
}

export function KnowledgeCatalogView({
  catalog,
  query,
  inactive,
  offset,
  setQuery,
  setInactive,
  setOffset,
  ...navigation
}: Navigation & {
  catalog: KnowledgeCatalog;
  query: string;
  inactive: boolean;
  offset: number;
  setQuery(value: string): void;
  setInactive(value: boolean): void;
  setOffset(value: number): void;
}) {
  const next = useCallback(() => {
    if (catalog.nextOffset !== null) setOffset(catalog.nextOffset);
  }, [catalog.nextOffset, setOffset]);
  const previous = useCallback(() => setOffset(Math.max(0, offset - 50)), [offset, setOffset]);
  return (
    <>
      <View style={s.filters}>
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder="Search titles and tags"
          clearAccessibilityLabel="Clear"
          focusOnClear
          clearOnEscape
          fullWidth
          size="sm"
        />
        <View style={s.toggle}>
          <Text style={s.caption}>Include Draft and History</Text>
          <Switch
            value={inactive}
            onValueChange={setInactive}
            accessibilityLabel="Include Draft and History"
          />
        </View>
      </View>
      <ScrollView
        style={s.list}
        contentContainerStyle={s.listContent}
        keyboardShouldPersistTaps="handled"
      >
        {!query && catalog.roots.length > 0 ? (
          <View>
            <Text style={s.label}>Project map</Text>
            {catalog.roots.map((root) => (
              <RootRow key={root.slug} slug={root.slug} {...navigation} />
            ))}
          </View>
        ) : null}
        <View>
          <Text style={s.label}>{`Entries (${catalog.total})`}</Text>
          {catalog.records.map((page) => (
            <PageRow key={page.id} page={page} {...navigation} />
          ))}
          {!catalog.records.length ? (
            <Text style={s.message}>
              {query || !inactive
                ? "No matching Knowledge pages."
                : "No entries yet. Use New entry to start a draft."}
            </Text>
          ) : null}
        </View>
      </ScrollView>
      {offset || catalog.nextOffset !== null ? (
        <View style={s.pagination}>
          <Button variant="ghost" size="sm" onPress={previous} disabled={!offset}>
            Previous
          </Button>
          <Text
            style={s.caption}
          >{`${offset + 1}-${offset + catalog.records.length} of ${catalog.total}`}</Text>
          <Button variant="ghost" size="sm" onPress={next} disabled={catalog.nextOffset === null}>
            Next
          </Button>
        </View>
      ) : null}
    </>
  );
}

const s = StyleSheet.create((theme) => ({
  filters: {
    padding: theme.spacing[3],
    gap: theme.spacing[2],
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
  },
  toggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  caption: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted, flexShrink: 1 },
  list: { flex: 1, minHeight: 0 },
  listContent: {
    paddingHorizontal: theme.spacing[2],
    paddingBottom: theme.spacing[4],
    gap: theme.spacing[2],
  },
  label: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    fontWeight: theme.fontWeight.medium,
    paddingHorizontal: theme.spacing[2],
    paddingTop: theme.spacing[3],
    paddingBottom: theme.spacing[1],
  },
  message: {
    padding: theme.spacing[2],
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    padding: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
  },
  hover: { backgroundColor: theme.colors.surfaceSidebarHover },
  selected: { backgroundColor: theme.colors.surfaceSidebarSelected },
  title: { flex: 1, minWidth: 0, fontSize: theme.fontSize.sm, color: theme.colors.foreground },
  tooltip: { color: theme.colors.foreground, fontSize: theme.fontSize.sm },
  pagination: {
    padding: theme.spacing[1],
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderColor: theme.colors.border,
  },
}));
