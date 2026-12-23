// Shared by the layout and device settings, without pulling UI dependencies into storage.
export const WORKSPACE_TABS_RAIL_MIN_WIDTH = 180;
export const WORKSPACE_TABS_RAIL_MAX_WIDTH = 450;
export type TabOrientation = "horizontal" | "vertical";

export function clampWorkspaceTabRailWidth(width: number): number {
  return Math.round(
    Math.max(WORKSPACE_TABS_RAIL_MIN_WIDTH, Math.min(WORKSPACE_TABS_RAIL_MAX_WIDTH, width)),
  );
}
