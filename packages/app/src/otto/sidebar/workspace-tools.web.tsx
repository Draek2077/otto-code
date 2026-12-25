import { type ReactNode } from "react";
import { createPortal } from "react-dom";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { create } from "zustand";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useLeadingRegionLayout } from "@/shell-layout/provider";
import { useAppSettings } from "@/hooks/use-settings";

// Only a mounted, wide sidebar supplies a destination. Keep the actions in
// the workspace's React tree so its file, Git state and script handlers stay live.
const useTarget = create<{ node: HTMLDivElement | null }>(() => ({ node: null }));
function register(node: HTMLDivElement | null) {
  useTarget.setState({ node });
}
export function WorkspaceToolsSlot() {
  // A clean repo with no editor or scripts can have no available actions.
  return useRetainedPanelActive() ? (
    <>
      <style>{'[data-testid="sidebar-workspace-tools"]:empty { display: none; }'}</style>
      <div ref={register} />
    </>
  ) : null;
}
export function WorkspaceTools({
  active,
  children,
}: {
  active: boolean;
  children: (compact: boolean) => ReactNode;
}) {
  const { width } = useLeadingRegionLayout();
  const compact = useIsCompactFormFactor();
  const list = useAppSettings().settings.workspaceToolsPlacement === "workspaceList" && !compact;
  const target = useTarget((state) => (list && active ? state.node : null));
  if (!list) return children(false);
  // A collapsed sidebar keeps ownership even when its portal slot is unmounted.
  if (!target) return null;
  return createPortal(
    <View testID="sidebar-workspace-tools" style={styles.row}>
      {children(width < 300)}
    </View>,
    target,
  );
}
const styles = StyleSheet.create((theme) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: theme.spacing[2],
    padding: theme.spacing[2],
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
  },
}));
