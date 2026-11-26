import { useMemo, useRef } from "react";
import type { View } from "react-native";
import { useIsCompactFormFactor } from "@/constants/layout";
import { selectIsAgentListOpen, usePanelStore } from "@/stores/panel-store";
import { useInstalledPlugin } from "@/plugins/registry";
import { groupPluginSidebarItems } from "@/plugins/sidebar-groups";
import { PluginSidebarItem } from "@/plugins/sidebar-items";
import { BrainHeaderPlacement } from "./header-placement";

/** Borrow the installed Brain's existing controller, glyph and navigation. */
export function WorkspaceBrainButton({ serverId }: { serverId: string }) {
  const compact = useIsCompactFormFactor();
  const sidebarOpen = usePanelStore((state) =>
    selectIsAgentListOpen(state, { isCompact: compact }),
  );
  const plugin = useInstalledPlugin(serverId, "otto-brain");
  const group = useMemo(
    () => groupPluginSidebarItems(plugin ? [plugin] : [], "footer")[0],
    [plugin],
  );
  const anchor = useRef<View | null>(null);
  if (sidebarOpen || !group) return null;
  return (
    <BrainHeaderPlacement value={true}>
      <PluginSidebarItem group={group} section="footer" fallbackAnchorRef={anchor} />
    </BrainHeaderPlacement>
  );
}
