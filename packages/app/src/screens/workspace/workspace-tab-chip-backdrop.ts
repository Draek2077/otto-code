import type { SurfaceBackdrop } from "@/styles/surface-backdrop";

// OTTO(workspace-tabs): the tab, running-status ring and close action share the
// pane fill when selected, even when focus moves to another pane.
export function resolveWorkspaceTabChipBackdrop({
  isActive,
  isHovered,
}: {
  isActive: boolean;
  isHovered: boolean;
}): SurfaceBackdrop {
  if (isActive) return "surface0";
  return isHovered ? "surfaceSidebarHover" : "surfaceSidebar";
}
