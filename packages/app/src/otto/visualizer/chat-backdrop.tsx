import { createContext, useState, type ReactNode } from "react";
import { View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useSettings } from "@/hooks/use-settings";
import type { Theme } from "@/styles/theme";
import { buildVisualizerPalette } from "./palette";
import { visualizerPlacement } from "./preferences";
import { usePaneContext } from "@/panels/pane-context";
import { useVisualizerBackgroundState } from "./background-state";

export const VisualizerBackdropPeek = createContext<(peek: boolean) => void>(() => {});

/** Continue the stage color around the composer without resizing the graph viewport. */
export function VisualizerChatBackdrop({ children }: { children: ReactNode }) {
  const enabled = useSettings((settings) => visualizerPlacement(settings) === "background");
  const {
    workspace: { serverId, workspaceId },
    tabId,
  } = usePaneContext();
  const key = `${serverId}:${workspaceId}:${tabId}`;
  const hidden = useVisualizerBackgroundState((state) => state.hidden[key] === true);
  const [peek, setPeek] = useState(false);
  const visibleOpacity = peek ? 0.25 : 0.8;
  const opacity = hidden ? 0 : visibleOpacity;
  return (
    <VisualizerBackdropPeek.Provider value={setPeek}>
      <View style={styles.root} testID="chat-visualizer-surface">
        {enabled ? <ThemedBackdropPaint opacity={opacity} uniProps={backdropProps} /> : null}
        {children}
      </View>
    </VisualizerBackdropPeek.Provider>
  );
}

function BackdropPaint({ background, opacity }: { background: string; opacity: number }) {
  return (
    <View pointerEvents="none" style={[styles.background, { backgroundColor: background }]}>
      <View style={styles.tint(opacity)} />
    </View>
  );
}
const ThemedBackdropPaint = withUnistyles(BackdropPaint);
// Palette arithmetic needs resolved hex values. Stylesheet factories receive
// CSS variables on web, which would produce a different base than the guest.
const backdropProps = (theme: Theme) => ({
  background: buildVisualizerPalette({
    colorScheme: theme.colorScheme,
    colors: { ...theme.colors, background: theme.colors.surface0 },
  }).background,
});

const styles = StyleSheet.create((theme) => ({
  root: { flex: 1, minHeight: 0 },
  tint: (opacity: number) => ({
    position: "absolute",
    inset: 0,
    backgroundColor: theme.colors.surface0,
    opacity,
  }),
  background: { position: "absolute", inset: 0 },
}));
