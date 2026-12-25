import { shouldMountExplorerContent } from "@/mobile-panels/model";
import { isNative } from "@/constants/platform";
import { usePanelStore } from "@/stores/panel-store";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  FileExplorerCloseGestureContext,
  useCloseFileExplorerGesture,
} from "@/mobile-panels/gestures";
import { useIsMobilePanelActive } from "@/mobile-panels/provider";
import { MobilePanelOverlay } from "@/mobile-panels/presentation";
import { RetainedPanelActivity } from "@/components/retained-panel";
import { useTrailingRegionLayout } from "@/shell-layout/provider";
import { ResizableDockFrame } from "@/shell-layout/resizable-dock-frame";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
// OTTO(sidebars)
import { useSidebarPeek } from "@/otto/sidebar/peek";
import { ExplorerPeekWidth } from "@/otto/sidebar/explorer";
import { resolveExplorerSidebarWidth } from "@/components/explorer-sidebar-layout";
import { useExplorerGeometry } from "./geometry";
import type { ExplorerFrameProps } from "./frame-props";

function ExplorerFrameBase({
  children,
  surfaceColor,
  isWorkspaceActive,
  persistenceKey,
}: ExplorerFrameProps) {
  const trailing = useTrailingRegionLayout();
  const containerWidth = trailing.containerWidth;
  const overlay = trailing.placement === "overlay";
  const peek = useSidebarPeek("right", isWorkspaceActive && trailing.placement === "hidden");
  const dockOpen = peek.visible || trailing.placement === "dock";
  const settledOpen = useIsMobilePanelActive("file-explorer");
  const requested = usePanelStore((state) => state.mobilePanel.target === "file-explorer");
  const [previewReady, setPreviewReady] = useState(false);
  useEffect(() => {
    if (!isNative || !overlay || previewReady) return;
    const task = requestIdleCallback(() => setPreviewReady(true));
    return () => cancelIdleCallback(task);
  }, [overlay, previewReady]);
  const active = isWorkspaceActive && (overlay ? settledOpen : dockOpen);
  const resizeEnabled = isWorkspaceActive && dockOpen;
  const { gesture, gestureRef } = useCloseFileExplorerGesture(isWorkspaceActive && overlay);
  const resize = useWorkspaceLayoutStore((state) => state.resizeExplorerSidebar);
  // OTTO(sidebars): hidden regions have zero allocated width. Read the same saved
  // width as the dock without claiming space in the workspace.
  const preferredWidth = useWorkspaceLayoutStore((state) =>
    peek.visible ? state.explorerSidebarWidthByWorkspace[persistenceKey] : undefined,
  );
  const resolvedWidth = peek.visible
    ? resolveExplorerSidebarWidth({
        requestedWidth: preferredWidth,
        containerWidth,
        minWidth: trailing.minWidth,
      })
    : trailing.width;
  const onResize = useCallback(
    (width: number) => {
      if (width === resolvedWidth) return;
      resize(persistenceKey, width);
    },
    [persistenceKey, resize, resolvedWidth],
  );
  const geometry = useExplorerGeometry({
    width: resolvedWidth,
    minWidth: trailing.minWidth,
    containerWidth,
    insets: trailing.insets,
    overlay,
    resizeEnabled,
    onResize,
  });
  return peek.render(
    <RetainedPanelActivity active={active}>
      <FileExplorerCloseGestureContext value={gestureRef}>
        <MobilePanelOverlay
          panel="file-explorer"
          closeGesture={gesture}
          presentation={overlay ? "overlay" : "dock"}
          dockVisible={dockOpen}
          panelStyle={[{ backgroundColor: surfaceColor }, geometry.panelStyle]}
        >
          <ResizableDockFrame
            width={geometry.dockWidth}
            docked={!overlay}
            dragging={geometry.dragging}
            dragWidth={geometry.dragWidth}
          >
            <View style={styles.content}>
              {resizeEnabled ? geometry.resizeHandle : null}
              {shouldMountExplorerContent({
                defer: isNative && overlay,
                requested,
                previewReady,
              }) && (
                <ExplorerPeekWidth value={peek.visible ? geometry.dockWidth : null}>
                  {children}
                </ExplorerPeekWidth>
              )}
            </View>
          </ResizableDockFrame>
        </MobilePanelOverlay>
      </FileExplorerCloseGestureContext>
    </RetainedPanelActivity>,
  );
}
export const ExplorerFrame = withUnistyles(ExplorerFrameBase, (theme) => ({
  surfaceColor: theme.colors.surfaceSidebar,
}));
const styles = StyleSheet.create({
  content: { flex: 1, minHeight: 0 },
});
