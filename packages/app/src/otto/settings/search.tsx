import { useCallback, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { ScrollView, Text, View, type PressableStateCallbackType } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { useLocalSearchParams, useRouter } from "expo-router";
import { PageLayout } from "@/components/page-layout";
import { SearchTarget, useSettingsTarget } from "./search-target";
import { PressHighlight } from "@/components/ui/press-highlight";
import { SearchField } from "@/components/ui/search-field";
import type { AppSettings } from "@/hooks/use-settings";
import type { SettingsView } from "@/navigation/settings-navigation";
import { useSidebarArrangement, useSidebarLayout, sidebarPlaces } from "@/sidebar-nav";
import { buildShortcutSections } from "@/core-actions";
import { getDisplayPlatform, hasActiveOverlay, useKeybindings } from "@/keyboard";
import { isImeComposingKeyboardEvent } from "@/utils/keyboard-ime";
import { useInstalledPlugins } from "@/plugins/registry";
import { usePluginShortcutSections } from "@/plugins/shortcuts";
import type { useSettingsSidebarScroll } from "@/navigation/settings-presentation";
import type { HostFeatureName } from "@/runtime/host-features";
import { useSessionStore } from "@/stores/session-store";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { visualizerEnabled } from "../visualizer/preferences";
import { registeredHostScreens, sectionAvailable } from "./host-screens";
import { useZoomRecorderStatus } from "../zoom-recorder/use-status";
import {
  ZOOM_RECORDER_SETTING,
  matchingSettings,
  settingsCatalog,
  settingDestination,
  settingTarget,
  type SearchSection,
  type SettingResult,
} from "./search-catalog";

export function useSettingsSearch({
  sections,
  plugins,
  view,
  serverId,
  desktop,
  settings,
}: {
  sections: readonly SearchSection[];
  plugins: Parameters<typeof settingsCatalog>[0]["plugins"];
  view: SettingsView;
  serverId: string | null;
  desktop: boolean;
  settings: AppSettings;
}) {
  const { t } = useTranslation();
  const { setting, addHost } = useLocalSearchParams<{ setting?: string; addHost?: string }>();
  const flags = useSessionStore((state) =>
    serverId ? state.sessions[serverId]?.serverInfo?.features : undefined,
  );
  const { arrangement } = useSidebarArrangement(useSidebarLayout());
  const visualizer = visualizerEnabled(settings);
  const bindings = useKeybindings();
  const pluginSections = usePluginShortcutSections(useInstalledPlugins());
  const { promptSuggestionsEnabled: suggestions, vimKeybindings: vim } = settings;
  const catalog = useMemo(() => {
    const features = new Set<HostFeatureName>();
    for (const [name, value] of Object.entries(flags ?? {})) {
      if (value === true) features.add(name as HostFeatureName);
    }
    const screens = registeredHostScreens(serverId, plugins, features);
    const availableSections = sections.filter((item) =>
      sectionAvailable(item.id, screens, features),
    );
    // Opening the menu only needs section visibility. Build the row index on
    // first search or deep link, scoped to this exact host and plugin snapshot.
    let rows: SettingResult[] | undefined;
    function getRows() {
      rows ??= settingsCatalog({
        t,
        sidebar: sidebarPlaces(arrangement).flatMap((place) =>
          place.entries.map(({ item }) => item),
        ),
        shortcuts: buildShortcutSections({
          bindings,
          platform: getDisplayPlatform(),
          translate: t,
          sections: pluginSections,
        }),
        sections,
        plugins,
        desktop,
        serverId,
        features,
        visualizer,
        suggestions,
        vim,
      });
      return rows;
    }
    return { getRows, screens, availableSections };
  }, [
    t,
    arrangement,
    bindings,
    pluginSections,
    sections,
    plugins,
    desktop,
    serverId,
    flags,
    visualizer,
    suggestions,
    vim,
  ]);
  const target = setting ? settingTarget(catalog.getRows(), view, setting) : undefined;
  const autoFocus =
    !setting &&
    !addHost &&
    (view.kind === "root" || (view.kind === "section" && view.section === "general"));
  return { ...catalog, target, serverId, autoFocus };
}
export type SettingsSearchState = ReturnType<typeof useSettingsSearch>;

export function SettingsPage({
  item,
  ...props
}: ComponentProps<typeof PageLayout> & { item?: SettingResult }) {
  const target = useSettingsTarget(item);
  return (
    <SearchTarget.Provider value={target}>
      <PageLayout {...props} viewport={target ?? undefined} />
    </SearchTarget.Provider>
  );
}

function Result({
  wide,
  row,
  select,
  offline,
}: {
  wide: boolean;
  row: SettingResult;
  select(row: SettingResult): void;
  offline: boolean;
}) {
  // Host appearance belongs to the app. The remaining host rows need a live page.
  const needsHost = row.plugin || (row.label && row.section !== "hosts");
  const disabled = Boolean(row.unavailable || (offline && needsHost));
  const press = useCallback(() => select(row), [row, select]);
  const state = useMemo(() => ({ disabled }), [disabled]);
  const resultStyle = useCallback(
    ({ hovered, pressed }: PressableStateCallbackType & { hovered?: boolean }) => [
      styles.result,
      !wide && styles.compactResult,
      !disabled && Boolean(hovered) && styles.hovered,
      !disabled && pressed && styles.pressed,
    ],
    [wide, disabled],
  );
  const hint = [row.description, row.unavailable, offline ? "Host disconnected" : null]
    .filter(Boolean)
    .join(" ");
  return (
    <PressHighlight
      accessibilityRole="button"
      accessibilityLabel={[row.title, row.scope, row.category, row.reveal]
        .filter(Boolean)
        .join(", ")}
      accessibilityHint={hint}
      accessibilityState={state}
      testID={"settings-search-result-" + row.id}
      disabled={disabled}
      onPress={press}
      style={resultStyle}
      highlightStyle={styles.pressed}
    >
      <Text style={[styles.title, disabled && styles.unavailable]}>{row.title}</Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {row.reveal ? <Text style={styles.hint}>{row.reveal}</Text> : null}
    </PressHighlight>
  );
}

export function SettingsSearchMenu({
  search,
  guardNavigation,
  onBackToWorkspace,
  sidebarScroll,
  wide,
  hostName,
  addHost,
  children,
}: {
  search: SettingsSearchState;
  guardNavigation: (navigate: () => void) => void;
  onBackToWorkspace: () => void;
  sidebarScroll: ReturnType<typeof useSettingsSidebarScroll>;
  wide: boolean;
  hostName?: string;
  addHost(): void;
  children: ReactNode;
}) {
  const router = useRouter();
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const scroll = sidebarScroll.ref;
  const { getRows, serverId, autoFocus } = search;
  const connected = useHostRuntimeIsConnected(serverId ?? "");
  const matches = useMemo(
    () => (query.trim() ? matchingSettings(getRows(), query) : []),
    [query, getRows],
  );
  // Check the local recorder only for a matching search, never just for opening Settings.
  const { status: recorder } = useZoomRecorderStatus(
    matches.some((item) => item.id === ZOOM_RECORDER_SETTING),
  );
  const groups = useMemo(() => {
    const grouped = new Map<string, SettingResult[]>();
    for (const item of matches) {
      if (item.id === ZOOM_RECORDER_SETTING && !recorder?.available) continue;
      let scope: string = item.scope;
      if (item.scope === "Host")
        scope = [t("settings.groups.host"), hostName].filter(Boolean).join(" · ");
      if (item.scope === "App") scope = t("settings.groups.app");
      const key = scope + " · " + item.category;
      const group = grouped.get(key) ?? [];
      group.push(item);
      grouped.set(key, group);
    }
    return grouped;
  }, [matches, recorder?.available, t, hostName]);
  const change = useCallback(
    (text: string) => {
      setQuery(text);
      scroll.current?.scrollTo({ y: 0, animated: false });
    },
    [scroll],
  );
  // The global Escape binding skips editable fields. While search owns focus, clear it
  // first, then take the same guarded path back to the workspace as the sidebar button.
  const onSearchKeyPress = useCallback<
    NonNullable<ComponentProps<typeof SearchField>["onKeyPress"]>
  >(
    (event) => {
      const key = event.nativeEvent as Partial<KeyboardEvent>;
      if (
        key.key !== "Escape" ||
        key.repeat ||
        key.altKey ||
        key.ctrlKey ||
        key.metaKey ||
        key.shiftKey ||
        event.defaultPrevented ||
        isImeComposingKeyboardEvent(key) ||
        hasActiveOverlay()
      ) {
        return;
      }
      event.preventDefault();
      if (query) change("");
      else onBackToWorkspace();
    },
    [change, onBackToWorkspace, query],
  );
  const select = useCallback(
    (item: SettingResult) => {
      const destination = settingDestination(item, serverId);
      if (!destination) {
        if (!serverId && item.scope === "Host" && !item.unavailable) addHost();
        return;
      }
      guardNavigation(() => {
        if (wide) router.replace(destination);
        else router.push(destination);
      });
    },
    [addHost, guardNavigation, serverId, router, wide],
  );
  let body = children;
  if (query.trim()) {
    body = (
      <View style={styles.results} testID="settings-search-results">
        {groups.size === 0 ? (
          <Text accessibilityLiveRegion="polite" style={styles.hint}>
            No settings found
          </Text>
        ) : null}
        {Array.from(groups, ([key, items]) => (
          <View key={key} style={styles.group}>
            <Text accessibilityRole="header" style={styles.groupTitle}>
              {key}
            </Text>
            {items.map((item) => (
              <Result
                key={item.id}
                wide={wide}
                row={item}
                offline={(item.scope === "Host" || !!item.plugin) && !!serverId && !connected}
                select={select}
              />
            ))}
          </View>
        ))}
      </View>
    );
  }
  return (
    <>
      <View style={styles.field}>
        <SearchField
          value={query}
          onChangeText={change}
          onKeyPress={wide ? onSearchKeyPress : undefined}
          testID="settings-search-input"
          clearTestID="settings-search-clear"
          fullWidth
          autoFocus={autoFocus}
          focusOnClear
          placeholder="Search settings..."
          accessibilityLabel="Search settings"
          clearAccessibilityLabel="Clear search"
        />
      </View>
      {wide ? (
        <ScrollView
          {...sidebarScroll}
          style={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          testID="settings-sidebar-scroll-body"
        >
          {body}
        </ScrollView>
      ) : (
        body
      )}
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  field: {
    flexDirection: "row",
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[2],
  },
  scroll: { flex: 1 },
  results: { padding: theme.spacing[2], gap: theme.spacing[4] },
  group: { gap: theme.spacing[1] },
  groupTitle: {
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  compactResult: { minHeight: 44 },
  result: {
    minHeight: 36,
    justifyContent: "center",
    padding: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.surface1,
    gap: theme.spacing[1],
  },
  hovered: { backgroundColor: theme.colors.surface2 },
  unavailable: { color: theme.colors.foregroundMuted },
  pressed: { backgroundColor: theme.colors.interactionHighlight },
  title: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
    fontWeight: theme.fontWeight.medium,
  },
  hint: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
}));
