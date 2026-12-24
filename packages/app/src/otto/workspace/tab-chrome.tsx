import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { isWeb } from "@/constants/platform";
import type { SurfaceBackdrop } from "@/styles/surface-backdrop";

// Paint behind the trigger so selection never changes the label or drag measurements.
// The open side covers the divider, while an inactive hover leaves it visible.
export function WorkspaceTabChrome({
  vertical,
  selected,
  backdrop,
}: {
  vertical: boolean;
  selected: boolean;
  backdrop: SurfaceBackdrop;
}) {
  return (
    <View
      pointerEvents="none"
      testID="workspace-tab-chrome"
      style={[
        styles.fill(backdrop),
        vertical ? styles.left : styles.top,
        selected ? styles.outline(vertical, backdrop) : styles.hover,
      ]}
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  fill: (backdrop: SurfaceBackdrop) => ({
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: theme.colors[backdrop],
  }),
  top: {
    borderTopLeftRadius: theme.borderRadius.lg,
    borderTopRightRadius: theme.borderRadius.lg,
  },
  left: {
    borderTopLeftRadius: theme.borderRadius.lg,
    borderBottomLeftRadius: theme.borderRadius.lg,
  },
  hover: { top: 1, bottom: 1, left: 1, right: 1 },
  outline: (vertical: boolean, backdrop: SurfaceBackdrop) => {
    const direction = vertical ? "right" : "bottom";
    const fill = theme.colors[backdrop];
    const accent = theme.colors.accent;
    return {
      borderTopWidth: 1,
      borderLeftWidth: 1,
      borderBottomWidth: vertical ? 1 : 0,
      borderRightWidth: vertical ? 0 : 1,
      borderColor: isWeb ? "transparent" : theme.colors.accent,
      ...(isWeb
        ? ({
            // Clip a flat pane fill over the gradient, leaving only the 1px outline.
            backgroundImage:
              `linear-gradient(${fill}, ${fill}), ` +
              `linear-gradient(to ${direction}, color-mix(in srgb, ${accent} 50%, transparent), ${theme.colors.border})`,
            backgroundOrigin: "border-box",
            backgroundClip: "padding-box, border-box",
          } as object)
        : {}),
    };
  },
}));
