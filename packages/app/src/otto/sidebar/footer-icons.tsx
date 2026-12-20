/** Otto-owned placement: Brain joins the existing bottom icon line, not the footer's row panel. */
import { useCallback, useContext, useRef } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { ReportFooterIconWidth } from "./footer-width";
import { PluginSidebarItem } from "@/plugins/sidebar-items";
import type { SidebarNavItem } from "@/sidebar-nav/model";
import { useSidebarNavItems } from "@/sidebar-nav";

export function isOttoFooterIcon(item: SidebarNavItem<"footer">): boolean {
  return (
    item.kind === "plugin" &&
    item.group.pluginId === "otto-brain" &&
    item.group.contributionId === "brain"
  );
}

export function OttoSidebarFooterIcons({ onBeforeNavigate }: { onBeforeNavigate?: () => void }) {
  const { items } = useSidebarNavItems("footer");
  const anchorRef = useRef<View | null>(null);
  const reportWidth = useContext(ReportFooterIconWidth);
  const measure = useCallback(
    (event: LayoutChangeEvent) => {
      reportWidth(event.nativeEvent.layout.width);
    },
    [reportWidth],
  );
  return (
    <View ref={anchorRef} collapsable={false} onLayout={measure}>
      {items.map((item) =>
        item.visible && item.kind === "plugin" && isOttoFooterIcon(item) ? (
          <PluginSidebarItem
            key={item.key}
            group={item.group}
            section="footer"
            fallbackAnchorRef={anchorRef}
            onBeforeNavigate={onBeforeNavigate}
          />
        ) : null,
      )}
    </View>
  );
}
