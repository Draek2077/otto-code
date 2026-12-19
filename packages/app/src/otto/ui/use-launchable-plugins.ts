import { useMemo } from "react";
import { useAppSettings } from "@/hooks/use-settings";
import { useInstalledPlugins } from "@/plugins/registry";
import { visualizerEnabled } from "../visualizer/preferences";

/** Filter only launch actions. Settings and retained tabs still need the installed plugin. */
export function useLaunchablePlugins() {
  const installed = useInstalledPlugins();
  const { settings, isLoading } = useAppSettings();
  const showVisualizer = !isLoading && visualizerEnabled(settings);
  return useMemo(
    () =>
      showVisualizer ? installed : installed.filter((plugin) => plugin.id !== "otto-visualizer"),
    [installed, showVisualizer],
  );
}
