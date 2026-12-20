import { useCallback, useMemo, type KeyboardEvent } from "react";
import { Text, View } from "react-native";
import Repeat2 from "lucide-react-native/icons/repeat-2";
import X from "lucide-react-native/icons/x";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIconButtonChromeStyle } from "@/components/ui/icon-button-chrome";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { Theme } from "@/styles/theme";
import { isWeb } from "@/constants/platform";
import type { useAutonomousMode } from "./use-mode";

type Mode = ReturnType<typeof useAutonomousMode>;
const Autoplay = withUnistyles(Repeat2);
const Close = withUnistyles(X);
const activeIcon = (theme: Theme) => ({ color: theme.colors.accent });
const idleIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

export function AutonomousModeToggle({ mode }: { mode: Mode }) {
  // RN Web synthesizes Enter for switches, but reserves Space for button roles.
  const space = useCallback(
    (event: KeyboardEvent) => {
      if (event.key !== " " || mode.pending) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) mode.toggle();
    },
    [mode],
  );
  const keyboard = isWeb ? { onKeyDown: space } : {};
  const style = useIconButtonChromeStyle({
    size: "small",
    round: true,
    active: mode.enabled,
    style: styles.toggle,
  });
  const state = useMemo(
    () => ({ checked: mode.enabled, disabled: mode.pending }),
    [mode.enabled, mode.pending],
  );
  if (!mode.available) return null;
  const label = mode.enabled ? "Autonomous mode on" : "Autonomous mode off";
  return (
    <Tooltip delayDuration={0} enabledOnDesktop enabledOnMobile={false}>
      <TooltipTrigger
        {...keyboard}
        accessibilityRole="switch"
        accessibilityLabel={label}
        accessibilityState={state}
        aria-checked={mode.enabled}
        disabled={mode.pending}
        focusable
        onPress={mode.toggle}
        style={style}
        testID="composer-autonomous-toggle"
      >
        <Autoplay size={16} uniProps={mode.enabled ? activeIcon : idleIcon} />
      </TooltipTrigger>
      <TooltipContent side="top" align="end" offset={8}>
        <Text style={styles.text}>{label}</Text>
      </TooltipContent>
    </Tooltip>
  );
}

export function AutonomousModeStatus({ mode }: { mode: Mode }) {
  if (!mode.available) return null;
  let message = "";
  if (mode.enabled && mode.sentCount > 0) {
    if (mode.limit !== null && mode.sentCount >= mode.limit)
      message = `Autonomous mode paused after ${mode.limit} suggested prompts. Send a message to continue.`;
    else if (mode.limit === null) message = `Following suggested prompts: ${mode.sentCount} sent.`;
    else message = `Following suggested prompts: ${mode.sentCount} of ${mode.limit} sent.`;
  }
  if (!message && !mode.error) return null;
  return (
    <View style={styles.feedback}>
      {message ? (
        <View style={styles.status} testID="composer-follow-suggestion-track">
          <Text style={styles.message} testID="composer-follow-suggestion-message">
            {message}
          </Text>
          <ToolbarButton
            label="Turn off Autonomous mode"
            onPress={mode.stop}
            disabled={mode.pending}
            testID="composer-follow-suggestion-stop"
          >
            <Close size={16} uniProps={idleIcon} />
          </ToolbarButton>
        </View>
      ) : null}
      {mode.error ? (
        <Alert
          variant="error"
          size="sm"
          description={mode.error}
          testID="composer-autonomous-error"
        >
          {mode.saveFailed ? (
            <Button variant="outline" size="xs" onPress={mode.retry}>
              Retry
            </Button>
          ) : null}
        </Alert>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  toggle: {
    width: 28,
    height: 28,
    _web: {
      "_focus-visible": {
        outlineWidth: 2,
        outlineStyle: "solid",
        outlineColor: theme.colors.accent,
        outlineOffset: -2,
      },
    },
  },
  feedback: { gap: theme.spacing[2], paddingBottom: theme.spacing[2] },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    padding: theme.spacing[2],
    backgroundColor: theme.colors.surface1,
    borderRadius: theme.borderRadius.md,
  },
  message: { flex: 1, fontSize: theme.fontSize.sm, color: theme.colors.foreground },
  text: { color: theme.colors.foreground, fontSize: theme.fontSize.sm },
}));
