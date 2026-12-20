import { useCallback } from "react";
import { useAppSettings } from "@/hooks/use-settings";
import type { SidebarNavPreference } from "@/sidebar-nav";

// Retain the user's pre-upgrade History preference when the shortcut moves to the title bar.
export function historyShortcutVisible(items: readonly SidebarNavPreference[]) {
  return items.find((item) => item.key === "history")?.visible ?? true;
}

export function useHistoryShortcutVisible() {
  return historyShortcutVisible(useAppSettings().settings.sidebarNavItems);
}

export function useSetHistoryShortcutVisible() {
  const { updateSettings } = useAppSettings();
  return useCallback(
    (visible: boolean) => {
      void updateSettings(({ sidebarNavItems }) => {
        const next = [...sidebarNavItems];
        const index = next.findIndex((item) => item.key === "history");
        if (index < 0) next.push({ key: "history", visible });
        else next[index] = { ...next[index], visible };
        return { sidebarNavItems: next };
      });
    },
    [updateSettings],
  );
}
