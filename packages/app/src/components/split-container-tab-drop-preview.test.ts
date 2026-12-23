import { describe, expect, it } from "vitest";
import { computeTabDropPreview } from "@/components/split-container-tab-drop-preview";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";

function tab(tabId: string): WorkspaceTabDescriptor {
  return {
    key: tabId,
    tabId,
    kind: "draft",
    target: {
      kind: "draft",
      draftId: tabId,
    },
  };
}

describe("computeTabDropPreview", () => {
  const targetTabs = [tab("a"), tab("b"), tab("c"), tab("d")];

  it("returns a before-target insertion index for cross-pane drops on the left half", () => {
    expect(
      computeTabDropPreview({
        activePaneId: "source",
        activeTabId: "x",
        overPaneId: "target",
        overTabId: "c",
        targetTabs,
        orientation: "horizontal",
        activeRect: { left: 180, top: 0, width: 40, height: 30 },
        overRect: { left: 200, top: 0, width: 100, height: 30 },
      }),
    ).toEqual({
      paneId: "target",
      insertionIndex: 2,
      indicatorIndex: 2,
    });
  });

  it("returns an after-target insertion index for cross-pane drops on the right half", () => {
    expect(
      computeTabDropPreview({
        activePaneId: "source",
        activeTabId: "x",
        overPaneId: "target",
        overTabId: "c",
        targetTabs,
        orientation: "horizontal",
        activeRect: { left: 280, top: 0, width: 40, height: 30 },
        overRect: { left: 200, top: 0, width: 100, height: 30 },
      }),
    ).toEqual({
      paneId: "target",
      insertionIndex: 3,
      indicatorIndex: 3,
    });
  });

  it("adjusts same-pane drops so insertion indexes match arrayMove semantics", () => {
    expect(
      computeTabDropPreview({
        activePaneId: "pane",
        activeTabId: "b",
        overPaneId: "pane",
        overTabId: "d",
        targetTabs,
        orientation: "horizontal",
        activeRect: { left: 460, top: 0, width: 40, height: 30 },
        overRect: { left: 400, top: 0, width: 100, height: 30 },
      }),
    ).toEqual({
      paneId: "pane",
      insertionIndex: 3,
      indicatorIndex: 4,
    });
  });
  const rail = {
    activePaneId: "source",
    activeTabId: "x",
    overPaneId: "target",
    overTabId: "c",
    targetTabs,
    // OTTO(workspace-tabs): Use vertical geometry when the target is a rail.
    orientation: "vertical",
    overRect: { left: 0, top: 200, width: 160, height: 30 },
  } as const;

  it.each([
    { top: 190, index: 2 },
    { top: 200, index: 3 },
    { top: 211, index: 3 },
  ])("uses the Y midpoint on a rail of aligned chips at top=$top", ({ top, index }) => {
    expect(computeTabDropPreview({ ...rail, activeRect: { ...rail.overRect, top } })).toEqual({
      paneId: "target",
      insertionIndex: index,
      indicatorIndex: index,
    });
  });

  it.each([
    { activeTabId: "b", overTabId: "d", top: 210, insertionIndex: 3, indicatorIndex: 4 },
    { activeTabId: "d", overTabId: "a", top: 190, insertionIndex: 0, indicatorIndex: 0 },
    { activeTabId: "a", overTabId: "c", top: 190, insertionIndex: 1, indicatorIndex: 2 },
  ])(
    "keeps the visual boundary and the splice index distinct when moving $activeTabId over $overTabId",
    ({ activeTabId, overTabId, top, insertionIndex, indicatorIndex }) => {
      expect(
        computeTabDropPreview({
          ...rail,
          activePaneId: "target",
          activeTabId,
          overTabId,
          activeRect: { ...rail.overRect, top },
        }),
      ).toEqual({
        paneId: "target",
        insertionIndex,
        indicatorIndex,
      });
    },
  );

  it("follows the target axis when the Explorer row and workspace rail have different sizes", () => {
    const activeRect = { left: 90, top: 189, width: 48, height: 38 };
    expect(computeTabDropPreview({ ...rail, activeRect })?.indicatorIndex).toBe(2);
    expect(
      computeTabDropPreview({ ...rail, orientation: "horizontal", activeRect })?.indicatorIndex,
    ).toBe(3);
  });

  it("skips a collapsed rail row or a tab removed mid-drag", () => {
    const input = { ...rail, activeRect: rail.overRect };
    expect(
      computeTabDropPreview({ ...input, overRect: { ...rail.overRect, height: 0 } }),
    ).toBeNull();
    expect(computeTabDropPreview({ ...input, overTabId: "stale" })).toBeNull();
    expect(computeTabDropPreview({ ...input, activePaneId: "target" })).toBeNull();
  });
});
