import { voiceForChat } from "./profile-cues";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { Text } from "react-native";
import { Alert } from "@/components/ui/alert";
import { speechStyles } from "./styles";
import { IDLE_SPEECH_PLAYBACK } from "./playback";
import Volume2 from "lucide-react-native/icons/volume-2";
import Square from "lucide-react-native/icons/square";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { TOUCH_TARGET } from "@/components/ui/control-sizing";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { useSpeechPlayback } from "./playback-context";
import { useSpeechScope } from "./scope";
import { useHostFeature } from "@/runtime/host-features";
const idle = () => IDLE_SPEECH_PLAYBACK;
const noop = () => () => {};
const SpeakerIcon = withUnistyles(Volume2),
  StopIcon = withUnistyles(Square);
const iconColor = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
export function MessageSpeechButton({
  getContent,
  itemId,
  visible,
  dimmed,
}: {
  getContent: () => string;
  itemId: string;
  visible: boolean;
  dimmed: boolean;
}) {
  const { available, playing, error, press } = useMessagePlayback(getContent, itemId);
  const [focused, setFocused] = useState(false);
  const focus = useCallback(() => setFocused(true), []);
  const blur = useCallback(() => setFocused(false), []);
  const label = playing ? "Stop reading" : "Read aloud";
  const tooltip = useMemo(
    () => <Text style={speechStyles.tooltip}>{error || label}</Text>,
    [error, label],
  );
  const shown = visible || playing || focused;
  const style = useMemo(
    () => [
      bubblePlaybackStyles.slot,
      shown && bubblePlaybackStyles.visible,
      shown && dimmed && !playing && !focused && bubblePlaybackStyles.dimmed,
    ],
    [shown, dimmed, playing, focused],
  );
  if (!available) return null;
  return (
    <>
      <ToolbarButton
        round
        testID="otto-assistant-playback"
        label={label}
        onPress={press}
        onFocus={focus}
        onBlur={blur}
        tooltip={tooltip}
        style={style}
        hitSlop={playbackHitSlop}
        pointerEvents={shown ? "auto" : "none"}
      >
        {playing ? (
          <StopIcon size={ICON_SIZE.xs} uniProps={iconColor} />
        ) : (
          <SpeakerIcon size={ICON_SIZE.xs} uniProps={iconColor} />
        )}
      </ToolbarButton>
      {error ? <Alert variant="error" size="sm" description={error} /> : null}
    </>
  );
}

function useMessagePlayback(getContent: () => string, itemId: string) {
  const scope = useSpeechScope();
  const playback = useSpeechPlayback();
  const available = useHostFeature(scope?.serverId, "ottoSpeech");
  const snapshot = useSyncExternalStore(playback?.subscribe ?? noop, playback?.getSnapshot ?? idle);
  const key = scope ? `${scope.serverId}:${scope.agentId}:message:${itemId}` : "";
  const playing =
    snapshot.key === key ||
    Boolean(
      scope &&
      snapshot.itemId === itemId &&
      snapshot.key?.startsWith(`${scope.serverId}:${scope.agentId}:auto:`),
    );
  const press = useCallback(() => {
    if (!scope || !playback) return;
    if (playing) playback.stop();
    else
      playback.speak({
        ...voiceForChat(scope.serverId, scope.agentId),
        hostId: scope.serverId,
        key,
        text: getContent(),
        itemId,
      });
  }, [scope, playback, playing, key, getContent, itemId]);
  return {
    available: Boolean(available && scope && playback),
    playing,
    press,
    error: snapshot.errorKey === key ? snapshot.error : null,
  };
}
export function SettledMessageSpeech({
  message,
  itemId,
  settled,
  visible,
  dimmed,
}: {
  message: string;
  itemId: string | undefined;
  settled: boolean;
  visible: boolean;
  dimmed: boolean;
}) {
  const content = useCallback(() => message, [message]);
  return settled && itemId ? (
    <MessageSpeechButton getContent={content} itemId={itemId} visible={visible} dimmed={dimmed} />
  ) : null;
}

// Otto 0.9 used a 12px speaker with 4px of padding and a 1px border.
// Extend the native touch target without painting or reserving a toolbar-sized circle.
const playbackSize = ICON_SIZE.xs + 2 * (4 + 1);
const playbackHitSlop = (TOUCH_TARGET - playbackSize) / 2;
export const bubblePlaybackStyles = StyleSheet.create((theme) => {
  const inset = theme.spacing[1];
  const clearance = playbackSize + 2 * inset;
  return {
    clearance: { minHeight: clearance, paddingRight: clearance },
    slot: {
      position: "absolute",
      width: playbackSize,
      height: playbackSize,
      right: inset,
      bottom: inset,
      borderRadius: theme.borderRadius.full,
      backgroundColor: theme.colors.surface2,
      borderWidth: theme.borderWidth[1],
      borderColor: theme.colors.border,
      opacity: 0,
    },
    visible: { opacity: 1 },
    dimmed: { opacity: 0.5 },
  };
});
