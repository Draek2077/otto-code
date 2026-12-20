import { useCallback, useRef, useState } from "react";
import AudioLines from "lucide-react-native/icons/audio-lines";
import { useQueryClient } from "@tanstack/react-query";
import { useAppSettings } from "@/hooks/use-settings";
import { APP_SETTINGS_QUERY_KEY } from "@/hooks/use-settings/storage";
import { useHostFeature } from "@/runtime/host-features";
import { useSessionStore } from "@/stores/session-store";
import { useToast } from "@/contexts/toast-context";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { HeaderToggleIcon } from "@/otto/ui/header-toggle-icon";
import { WakeWordButton } from "./wake/button";

function useVoiceCueControl(serverId: string) {
  const { settings, updateSettings } = useAppSettings();
  const supported = useHostFeature(serverId, "ottoSpeech");
  const voiceEnabled = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.capabilities?.voice?.voice?.enabled === true,
  );
  const toast = useToast(),
    cache = useQueryClient();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const active = !settings.agentVoiceCuesMuted;
  const toggle = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await updateSettings({ agentVoiceCuesMuted: active });
    } catch {
      await cache.invalidateQueries({ queryKey: APP_SETTINGS_QUERY_KEY });
      toast.error("Voice cues could not be changed. Try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, [active, cache, toast, updateSettings]);
  return {
    visible: supported && voiceEnabled && settings.agentVoiceCues,
    active,
    pending,
    toggle,
    label: active ? "Mute voice cues" : "Unmute voice cues",
  };
}

export function WorkspaceVoiceCuesButton({ serverId }: { serverId: string }) {
  const control = useVoiceCueControl(serverId);
  if (!control.visible) return null;
  return (
    <ToolbarButton
      label={control.label}
      selected={control.active}
      aria-pressed={control.active}
      disabled={control.pending}
      onPress={control.toggle}
      testID="workspace-voice-cues-button"
    >
      <HeaderToggleIcon icon={AudioLines} active={control.active} />
    </ToolbarButton>
  );
}

export function WorkspaceSpeechButtons({ serverId }: { serverId: string }) {
  return (
    <>
      <WakeWordButton active />
      <WorkspaceVoiceCuesButton serverId={serverId} />
    </>
  );
}

export function WorkspaceSpeechMenuItems({ serverId }: { serverId: string }) {
  const control = useVoiceCueControl(serverId);
  if (!control.visible) return null;
  return (
    <>
      <DropdownMenuLabel>Speech</DropdownMenuLabel>
      <DropdownMenuItem
        onSelect={control.toggle}
        disabled={control.pending}
        testID="workspace-header-voice-cues"
      >
        {control.label}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
    </>
  );
}
