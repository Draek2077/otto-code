import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import {
  SidebarSectionBody,
  SidebarSectionHeader,
} from "@/components/sidebar/sidebar-section-header";
import { SIDEBAR_ITEM_GAP } from "@/components/sidebar/sidebar-metrics";
import { SidebarShortcutGrid } from "@/otto/sidebar/shortcut-grid"; // OTTO(sidebar-shortcuts)
import { PluginSidebarItem } from "@/plugins/sidebar-items";
import type { PluginSidebarNavItem } from "@/sidebar-nav";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";

/** Extensions share the sidebar's responsive grid and remember their fold per device. */
export function PhonePluginsGroup({
  items,
  ruled,
  onBeforeNavigate,
}: {
  items: readonly PluginSidebarNavItem[];
  /** False when nothing above draws the rule. */
  ruled: boolean;
  onBeforeNavigate: () => void;
}) {
  const { t } = useTranslation();
  const collapsed = useSidebarCollapsedSectionsStore((state) => state.collapsedPlugins);
  const toggle = useSidebarCollapsedSectionsStore((state) => state.togglePluginsCollapsed);
  const rowsRef = useRef<View | null>(null);
  return (
    <View style={styles.group}>
      <SidebarSectionHeader
        title={t("sidebar.plugins.title")}
        collapsed={collapsed}
        onToggle={toggle}
        ruled={ruled}
        testID="sidebar-plugins-header"
      />
      {collapsed ? null : (
        <SidebarSectionBody first="headerRow" last="headerRow">
          <SidebarShortcutGrid
            groupRef={rowsRef}
            style={styles.rows}
            testID="sidebar-plugins"
            items={items.map((item) => ({
              key: item.key,
              content: (
                <PluginSidebarItem
                  group={item.group}
                  section="header"
                  presentation="inline"
                  fallbackAnchorRef={rowsRef}
                  onBeforeNavigate={onBeforeNavigate}
                />
              ),
            }))}
          />
        </SidebarSectionBody>
      )}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  group: {
    paddingHorizontal: theme.spacing[2],
  },
  rows: {
    paddingBottom: SIDEBAR_ITEM_GAP,
  },
}));
