import { useCallback, useRef, useState } from "react";
import Waypoints from "lucide-react-native/icons/waypoints";
import { useAppSettings } from "@/hooks/use-settings";
import { useToast } from "@/contexts/toast-context";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { openVisualizerPlacement, closeVisualizerPlacement, isVisualizerTab } from "./actions";
import { collectAllTabs, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { HeaderToggleIcon } from "@/otto/ui/header-toggle-icon";
import { useInstalledPlugin } from "@/plugins/registry";
import { useQueryClient } from "@tanstack/react-query";
import { APP_SETTINGS_QUERY_KEY } from "@/hooks/use-settings/storage";
import { visualizerEnabled } from "./preferences";
function useOpenVisualizer(serverId: string, workspaceId: string) {
  const { settings, isLoading } = useAppSettings();
  const plugin = useInstalledPlugin(serverId, "otto-visualizer");
  const cache = useQueryClient();
  const toast = useToast();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const tabOpen = useWorkspaceLayoutStore((state) => {
    const key = `${serverId}:${workspaceId}`;
    const layout = state.layoutByWorkspace[key];
    return (
      (layout ? collectAllTabs(layout.root).some((tab) => isVisualizerTab(tab.target)) : false) ||
      (state.sheetsByWorkspace[key] ?? []).some((sheet) => isVisualizerTab(sheet.tab.target))
    );
  });
  const showing = settings.visualizerPipOpen || settings.visualizerBackgroundOpen || tabOpen;
  const toggle = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      if (showing) await closeVisualizerPlacement(serverId, workspaceId);
      else
        await openVisualizerPlacement({
          serverId,
          workspaceId,
          placement: settings.visualizerSurface,
        });
    } catch (error) {
      await cache.invalidateQueries({ queryKey: APP_SETTINGS_QUERY_KEY });
      toast.error(error instanceof Error ? error.message : "Visualizer could not be changed.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, [cache, serverId, workspaceId, settings.visualizerSurface, showing, toast]);
  if (!plugin || isLoading || !visualizerEnabled(settings)) return null;
  return { showing, toggle, pending };
}
/** Compact navigation opens the same preferred surface. Placement stays inside Visualizer. */
export function VisualizerWorkspaceMenuItems({
  serverId,
  workspaceId,
}: {
  serverId: string;
  workspaceId: string;
}) {
  const action = useOpenVisualizer(serverId, workspaceId);
  if (!action) return null;
  const { showing, toggle, pending } = action;
  return (
    <DropdownMenuItem onSelect={toggle} disabled={pending}>
      {showing ? "Close Visualizer" : "Open Visualizer"}
    </DropdownMenuItem>
  );
}
export function VisualizerWorkspaceButton({
  serverId,
  workspaceId,
}: {
  serverId: string;
  workspaceId: string;
}) {
  const action = useOpenVisualizer(serverId, workspaceId);
  if (!action) return null;
  const { showing, toggle, pending } = action;
  return (
    <ToolbarButton
      label={showing ? "Close Visualizer" : "Open Visualizer"}
      selected={showing}
      aria-pressed={showing}
      disabled={pending}
      onPress={toggle}
      testID="workspace-visualizer-button"
    >
      <HeaderToggleIcon icon={Waypoints} active={showing} />
    </ToolbarButton>
  );
}
