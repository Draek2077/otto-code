import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import Ear from "lucide-react-native/icons/ear";
import EarOff from "lucide-react-native/icons/ear-off";
import { withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { useAppSettings } from "@/hooks/use-settings";
import { useToast } from "@/contexts/toast-context";
import { useQueryClient } from "@tanstack/react-query";
import { APP_SETTINGS_QUERY_KEY } from "@/hooks/use-settings/storage";
import { useWakeCapability } from "./use-capability";
import { getWakeStatus, subscribeWakeStatus } from "./status";
const ActiveIcon = withUnistyles(Ear),
  PausedIcon = withUnistyles(EarOff);
const muted = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const tones = {
  disabled: muted,
  paused: muted,
  starting: (theme: Theme) => ({ color: theme.colors.statusWarning }),
  listening: (theme: Theme) => ({ color: theme.colors.statusSuccess }),
  recording: (theme: Theme) => ({ color: theme.colors.statusDanger }),
  processing: (theme: Theme) => ({ color: theme.colors.statusWarning }),
  error: (theme: Theme) => ({ color: theme.colors.statusDanger }),
};
export function WakeWordButton({ active }: { active: boolean }) {
  const capability = useWakeCapability();
  const { settings, updateSettings } = useAppSettings();
  const toast = useToast();
  const cache = useQueryClient();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const status = useSyncExternalStore(subscribeWakeStatus, getWakeStatus);
  const toggle = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await updateSettings({ wakeWordListeningPaused: !settings.wakeWordListeningPaused });
    } catch {
      await cache.invalidateQueries({ queryKey: APP_SETTINGS_QUERY_KEY });
      toast.error("Hey Otto could not be changed. Try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, [cache, toast, updateSettings, settings.wakeWordListeningPaused]);
  if (!active || !capability.available || !settings.wakeWordEnabled) return null;
  const paused = settings.wakeWordListeningPaused;
  const label = paused ? "Resume Hey Otto listening" : `Pause Hey Otto listening (${status.state})`;
  return (
    <ToolbarButton
      testID="workspace-wake-word-button"
      aria-pressed={!paused}
      label={label}
      tooltip={status.error || label}
      selected={!paused}
      disabled={pending}
      onPress={toggle}
    >
      {paused ? (
        <PausedIcon size={16} uniProps={muted} />
      ) : (
        <ActiveIcon size={16} uniProps={tones[status.state]} />
      )}
    </ToolbarButton>
  );
}
