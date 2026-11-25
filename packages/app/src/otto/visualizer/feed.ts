import { collectAllTabs, useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import { useSessionStore } from "@/stores/session-store";
import { createVisualizerFeed, type VisualizerFeedState } from "./feed-owner";
import type { VisualizerBridge } from "./transport";
import type { VisualizerFeedSelection } from "./session-source";
export type { VisualizerFeedState } from "./feed-owner";
export function connectVisualizerFeed(
  serverId: string,
  workspaceId: string,
  bridge: VisualizerBridge,
  publish: (state: VisualizerFeedState) => void,
  demo = false,
  selection?: () => VisualizerFeedSelection,
) {
  const key = serverId + ":" + workspaceId;
  return createVisualizerFeed(
    workspaceId,
    bridge,
    publish,
    {
      readSession: () => useSessionStore.getState().sessions[serverId],
      readTabs: () => {
        const store = useWorkspaceLayoutStore.getState();
        const layout = store.layoutByWorkspace[key];
        const tabs = layout ? collectAllTabs(layout.root) : [];
        const sheets = store.sheetsByWorkspace[key] ?? [];
        return [...tabs, ...sheets.map((sheet) => sheet.tab)];
      },
      subscribe: useSessionStore.subscribe,
      subscribeLayout: useWorkspaceLayoutStore.subscribe,
    },
    demo,
    selection,
  );
}
