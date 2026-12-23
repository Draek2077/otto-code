import React, { act } from "react";
import { useDraggable } from "@dnd-kit/core";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SplitDropZone } from "./split-drop-zone";
import { useWorkspaceTabDrag } from "./workspace-tab-drag-context";
import {
  clearResidentBrowserWebviewsForTests,
  presentBrowserWebview,
} from "@/desktop/browser/resident-webviews";
import { WorkspaceTabDragScope } from "./workspace-tab-drag-scope.web";
import { workspaceRef } from "@/workspace/ref";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("@/screens/workspace/workspace-tab-presentation", () => ({
  WorkspaceTabPresentationResolver: ({
    children,
  }: {
    children: (tab: { label: string }) => React.ReactNode;
  }) => children({ label: "Tab" }),
  WorkspaceTabIcon: () => null,
}));

const TAB_DRAG_DATA = { kind: "workspace-tab", paneId: "pane-a", tabId: "tab-a" };
const NO_TABS: never[] = [];
function noop() {}

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function DraggableTab() {
  const { setNodeRef, listeners } = useDraggable({ id: "tab-a", data: TAB_DRAG_DATA });
  return (
    <button ref={setNodeRef} type="button" data-testid="tab" {...listeners}>
      Tab
    </button>
  );
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <WorkspaceTabDragScope
        layout={null}
        explorerSidebarPaneId={null}
        allowCrossPane
        workspace={workspaceRef("server-a", "workspace-a")}
        uiTabs={NO_TABS}
        onMoveTabToPane={noop}
        onReorderTabsInPane={noop}
        onSplitPane={noop}
      >
        <DraggableTab />
      </WorkspaceTabDragScope>,
    );
  });
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  clearResidentBrowserWebviewsForTests();
});

function presentBrowser(): HTMLElement {
  const anchor = document.createElement("div");
  Object.assign(anchor.style, {
    position: "fixed",
    left: "0",
    top: "100px",
    width: "400px",
    height: "300px",
  });
  document.body.appendChild(anchor);
  const webview = document.createElement("div");
  presentBrowserWebview("browser-a", webview, anchor, anchor, { mode: "responsive" });
  anchor.remove();
  if (!webview.parentElement) throw new Error("Expected a browser surface");
  return webview.parentElement;
}

function pointer(target: EventTarget, type: string, x: number, y = 5) {
  act(() => {
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, clientX: x, clientY: y }),
    );
  });
}

function startDrag() {
  const tab = container?.querySelector('[data-testid="tab"]');
  if (!tab) throw new Error("Expected a draggable tab");
  pointer(tab, "pointerdown", 5);
  pointer(document, "pointermove", 40);
}

// OTTO(workspace-tabs): the vertical rail sits to the left of its split target.
const paneStyle = { position: "fixed", left: 330, top: 0, width: 400, height: 300 } as const;
function PaneBody() {
  const { activeDragTabId, dropPreview } = useWorkspaceTabDrag();
  return (
    <div style={paneStyle}>
      <SplitDropZone paneId="pane-a" active={Boolean(activeDragTabId)} preview={dropPreview} />
    </div>
  );
}

it("previews and splits a single tab on the left edge beside its vertical rail", async () => {
  const onSplitPane = vi.fn();
  act(() => {
    root?.render(
      <WorkspaceTabDragScope
        layout={null}
        explorerSidebarPaneId={null}
        allowCrossPane
        workspace={workspaceRef("server-a", "workspace-a")}
        uiTabs={[{ tabId: "tab-a", target: { kind: "agent", agentId: "agent-a" }, createdAt: 0 }]}
        onMoveTabToPane={noop}
        onReorderTabsInPane={noop}
        onSplitPane={onSplitPane}
      >
        <DraggableTab />
        <PaneBody />
      </WorkspaceTabDragScope>,
    );
  });
  const tab = container?.querySelector<HTMLElement>('[data-testid="tab"]');
  if (!tab) throw new Error("Expected a draggable tab");
  Object.assign(tab.style, {
    position: "fixed",
    top: "0px",
    left: "4px",
    width: "326px",
    height: "32px",
  });
  pointer(tab, "pointerdown", 167);
  pointer(document, "pointermove", 180);
  await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  pointer(document, "pointermove", 325, 120);
  pointer(document, "pointermove", 345, 125);
  pointer(document, "pointermove", 355, 130);
  await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  await vi.waitFor(() =>
    expect(document.querySelector('[data-testid="split-drop-preview"]')).not.toBeNull(),
  );
  pointer(document, "pointerup", 355, 130);
  expect(onSplitPane).toHaveBeenCalledWith({
    tabId: "tab-a",
    targetPaneId: "pane-a",
    position: "left",
  });
});

describe("workspace tab drag over browser surfaces", () => {
  it("keeps the pointer until the tab is dropped", () => {
    const surface = presentBrowser();

    startDrag();
    expect(surface.style.pointerEvents).toBe("none");

    pointer(document, "pointerup", 40);
    expect(surface.style.pointerEvents).toBe("auto");
  });

  it("gives the pointer back when the drag is cancelled", () => {
    const surface = presentBrowser();

    startDrag();
    expect(surface.style.pointerEvents).toBe("none");
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", bubbles: true }));
    });

    expect(surface.style.pointerEvents).toBe("auto");
  });

  it("gives the pointer back when the workspace unmounts mid-drag", () => {
    const surface = presentBrowser();

    startDrag();
    expect(surface.style.pointerEvents).toBe("none");
    act(() => root?.render(null));

    expect(surface.style.pointerEvents).toBe("auto");
  });
});
