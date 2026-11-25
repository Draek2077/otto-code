import { collectAllTabs, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { persistAppSettings } from "@/hooks/use-settings";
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
  const workspaceKey = `${serverId}:${workspaceId}`;
  const store = useWorkspaceLayoutStore.getState();
  const layout = store.layoutByWorkspace[workspaceKey];
  const tabs = layout ? collectAllTabs(layout.root) : [];
  const sheets = store.sheetsByWorkspace[workspaceKey] ?? [];
  tabs.push(...sheets.map((sheet) => sheet.tab));
  // Remove only this workspace's Visualizer panels. Normal tab closing restores
  // the previous chat and collapses a split that existed just for Visualizer.
  for (const { tabId, target } of tabs) {
    if (
      target.kind === "plugin" &&
      target.pluginId === "otto-visualizer" &&
      target.panelId === "visualizer"
    )
      store.closeTab(workspaceKey, tabId);
  }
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
