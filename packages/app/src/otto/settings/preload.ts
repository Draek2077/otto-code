import { useEffect, type ComponentType } from "react";
import { useAppVisible } from "@/hooks/use-app-visible";
import type { SettingsScreenProps } from "@/screens/settings-screen";

type Screen = ComponentType<SettingsScreenProps>;
export type LoadSettingsScreen = () => Promise<Screen>;

// Share code only. The mounted screen always reads the current host, enabled
// plugin registry and preferences. No settings forms or host queries run here.
export function createSettingsLoader(loadScreen: LoadSettingsScreen) {
  let ready: Screen | undefined;
  let pending: Promise<Screen> | undefined;
  function load() {
    pending ??= loadScreen().then(
      (screen) => {
        ready = screen;
        return screen;
      },
      (error: unknown) => {
        pending = undefined;
        throw error;
      },
    );
    return pending;
  }
  return { load, current: () => ready };
}

export const settingsScreenLoader = createSettingsLoader(
  async () => (await import("@/screens/settings-screen")).default,
);

export function useSettingsPreload(ready: boolean) {
  const visible = useAppVisible();
  useEffect(() => {
    if (!ready || !visible || settingsScreenLoader.current()) return;
    const warm = () => {
      void settingsScreenLoader.load().catch(() => {
        // An actual visit retries with the usual error boundary and Back action.
      });
    };
    if (typeof requestIdleCallback === "function") {
      const handle = requestIdleCallback(warm);
      return () => cancelIdleCallback(handle);
    }
    const handle = setTimeout(warm, 1000);
    return () => clearTimeout(handle);
  }, [ready, visible]);
}
