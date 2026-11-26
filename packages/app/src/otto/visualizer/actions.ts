import { collectAllTabs, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { persistAppSettings } from "@/hooks/use-settings";

export function isVisualizerTab(target: { kind: string; pluginId?: string; panelId?: string }) {
  return (
    target.kind === "plugin" &&
    target.pluginId === "otto-visualizer" &&
    target.panelId === "visualizer"
  );
}
function closeVisualizerTabs(serverId: string, workspaceId: string) {
  const key = `${serverId}:${workspaceId}`;
  const store = useWorkspaceLayoutStore.getState();
  const layout = store.layoutByWorkspace[key];
  const tabs = layout ? collectAllTabs(layout.root) : [];
  tabs.push(...(store.sheetsByWorkspace[key] ?? []).map((sheet) => sheet.tab));
  for (const { tabId, target } of tabs) if (isVisualizerTab(target)) store.closeTab(key, tabId);
}
export async function closeVisualizerPlacement(serverId: string, workspaceId: string) {
  await persistAppSettings({ visualizerPipOpen: false, visualizerBackgroundOpen: false });
  closeVisualizerTabs(serverId, workspaceId);
}
export function activateVisualizerTab() {
  return persistAppSettings({
    visualizerPipOpen: false,
    visualizerBackgroundOpen: false,
    visualizerSurface: "tab",
  });
}
export async function openVisualizerPlacement({
  serverId,
  workspaceId,
  placement,
}: {
  serverId: string;
  workspaceId: string;
  placement: "tab" | "pip" | "background";
}) {
  if (placement === "tab") return openVisualizerPanel(serverId, workspaceId);
  await persistAppSettings({
    visualizerPipOpen: placement === "pip",
    visualizerBackgroundOpen: placement === "background",
    visualizerSurface: placement,
  });
  // Remove only this workspace's Visualizer panels. Normal tab closing restores
  // the previous chat and collapses a split that existed just for Visualizer.
  closeVisualizerTabs(serverId, workspaceId);
}
export async function openVisualizerPanel(serverId: string, workspaceId: string) {
  const { pluginRegistry } = await import("@/plugins/registry");
  const plugin = pluginRegistry
    .getSnapshot()
    .find((entry) => entry.serverId === serverId && entry.id === "otto-visualizer");
  if (
    !plugin?.workspacePanels.some(
      (panel) => panel.id === "visualizer" && panel.context === "workspace",
    )
  ) {
    throw new Error("Update or reconnect the host to use Visualizer.");
  }
  await activateVisualizerTab();
  return useWorkspaceLayoutStore.getState().openTab({
    workspaceKey: `${serverId}:${workspaceId}`,
    target: {
      kind: "plugin",
      pluginId: "otto-visualizer",
      panelId: "visualizer",
      context: "workspace",
    },
    intent: "reveal",
  });
}
