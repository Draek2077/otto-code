import { useCallback, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAppSettings } from "@/hooks/use-settings";
import { APP_SETTINGS_QUERY_KEY } from "@/hooks/use-settings/storage";
import type { ZoomRecorderBridge, ZoomRecorderStatus } from "./bridge";

export function useRecorderControl(
  bridge: ZoomRecorderBridge | undefined,
  status: ZoomRecorderStatus | null,
) {
  const { settings, updateSettings } = useAppSettings();
  const cache = useQueryClient();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const enabled = settings.zoomRecorderEnabled ?? status?.enabled ?? false;
  const active = status?.enabled === true;
  const change = useCallback(
    async (optIn: boolean, paused: boolean, removeModel = false) => {
      if (!bridge || busy.current) return;
      busy.current = true;
      setPending(true);
      setError("");
      const previous = {
        zoomRecorderEnabled: settings.zoomRecorderEnabled,
        zoomRecorderPaused: settings.zoomRecorderPaused,
      };
      try {
        await updateSettings({ zoomRecorderEnabled: optIn, zoomRecorderPaused: paused });
        try {
          if (removeModel) await bridge.deleteModel();
          else if (optIn && !paused) await bridge.enable();
          else await bridge.disable();
        } catch (failure) {
          await updateSettings(previous);
          throw failure;
        }
      } catch {
        await cache.invalidateQueries({ queryKey: APP_SETTINGS_QUERY_KEY });
        setError("Could not change transcription. Try again.");
      } finally {
        busy.current = false;
        setPending(false);
      }
    },
    [bridge, cache, settings.zoomRecorderEnabled, settings.zoomRecorderPaused, updateSettings],
  );
  const setEnabled = useCallback((value: boolean) => change(value, false), [change]);
  const togglePaused = useCallback(() => change(true, active), [active, change]);
  const deleteModel = useCallback(() => change(false, false, true), [change]);
  return { enabled, active, pending, error, setEnabled, togglePaused, deleteModel };
}
