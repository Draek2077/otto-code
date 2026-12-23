import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";

export interface TabDropPreview {
  paneId: string;
  insertionIndex: number;
  indicatorIndex: number;
}

// OTTO(workspace-tabs): A drop uses the target strip’s axis.
export type TabStripOrientation = "horizontal" | "vertical";

interface TabDropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface ComputeTabDropPreviewInput {
  activePaneId: string;
  activeTabId: string;
  overPaneId: string;
  overTabId: string;
  targetTabs: WorkspaceTabDescriptor[];
  orientation: TabStripOrientation;
  activeRect: TabDropRect;
  overRect: TabDropRect;
}

export function computeTabDropPreview(input: ComputeTabDropPreviewInput): TabDropPreview | null {
  const targetIndex = input.targetTabs.findIndex((tab) => tab.tabId === input.overTabId);
  // The destination strip controls insertion even when the source uses the other axis.
  const vertical = input.orientation === "vertical";
  const start = vertical ? "top" : "left";
  const extent = vertical ? "height" : "width";
  if (targetIndex < 0 || input.overRect[extent] <= 0) {
    return null;
  }

  const activeCenter = input.activeRect[start] + input.activeRect[extent] / 2;
  const overCenter = input.overRect[start] + input.overRect[extent] / 2;
  const insertAfterTarget = activeCenter >= overCenter;

  const indicatorIndex = targetIndex + (insertAfterTarget ? 1 : 0);
  let insertionIndex = indicatorIndex;
  if (input.activePaneId === input.overPaneId) {
    const sourceIndex = input.targetTabs.findIndex((tab) => tab.tabId === input.activeTabId);
    if (sourceIndex < 0) {
      return null;
    }
    if (sourceIndex < insertionIndex) {
      insertionIndex -= 1;
    }
    insertionIndex = Math.max(0, Math.min(input.targetTabs.length - 1, insertionIndex));
  }

  return {
    paneId: input.overPaneId,
    insertionIndex,
    indicatorIndex,
  };
}
