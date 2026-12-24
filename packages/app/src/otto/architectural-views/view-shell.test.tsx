/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ViewFrameProps, ViewFrameMessage } from "./frame-types";
import { INTERACTIVE_VIEW_MESSAGE_PREFIX } from "./view-bridge";
import { ViewLibrary } from "./library";

const origin = { location: "repository" as const, storeKey: "a".repeat(64) };
const metadata = {
  origin,
  viewId: "fixture",
  revision: "b".repeat(64),
  sourceStatus: "current",
  knowledgeReferences: [{ kind: "root", id: "architecture" }],
};
const view = {
  ...metadata,
  title: "Architecture",
  diagramType: "architecture",
  state: "published",
  renderedAt: "now",
};
const draft = {
  ...metadata,
  title: "Flow Sequence",
  diagramType: "sequence",
  draftId: "retained",
  base: { status: "reviewed", revision: null },
  authoringAgentId: null,
  authoringWorkspaceId: null,
  createdAt: "before",
  updatedAt: "now",
  starter: false,
};
const library = { views: [view], drafts: [draft], diagnostics: [], origins: [] };
const readLibrary = vi.fn(() => ({ data: library }));
const call = vi.fn(() => {
  throw new Error("Unexpected host request");
});
const commands = vi.fn<(message: ViewFrameMessage) => void>();
let frame: Pick<ViewFrameProps, "channel" | "onMessage"> | null = null;
vi.mock("./data", () => ({
  useViewClient: () => ({ call }),
  useViewLibrary: () => readLibrary(),
  useViewDocument: (_scope: unknown, _identity: unknown, selection: { kind: string }) => ({
    data:
      selection.kind === "draft"
        ? { kind: "draft", draft, specification: { diagram_type: "sequence" } }
        : { kind: "published", view, specification: { diagram_type: "architecture" } },
  }),
  useViewContent: () => ({ data: "<html><head></head><body></body></html>" }),
}));
vi.mock("./frame", () => ({
  ViewFrame: ({ channel, onMessage, onTransport }: ViewFrameProps) => {
    // Like the real frame, expose only the committed transport. The lazy
    // reader can render a frame before React has subscribed to its controller.
    React.useEffect(() => {
      frame = { channel, onMessage };
      onTransport(commands);
      return () => {
        frame = null;
        onTransport(null);
      };
    }, [channel, onMessage, onTransport]);
    return <div data-testid="fixture-frame" />;
  },
}));
vi.mock("./view-theme", () => ({
  buildInteractiveViewTheme: () => ({ scheme: "light", css: "" }),
}));
vi.mock("./authoring-form", () => ({ ViewAuthoringForm: () => <div>Author with a chat</div> }));
vi.mock("./draft-recovery", () => ({}));
vi.mock("./export", () => ({}));
vi.mock("@/utils/confirm-dialog", () => ({}));
vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: React.PropsWithChildren) => children,
  DropdownMenuContent: () => null,
  DropdownMenuTrigger: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <button type="button" aria-label={accessibilityLabel} />
  ),
}));
vi.mock("lucide-react-native", async (original) => ({
  ...(await original<typeof import("lucide-react-native")>()),
  Focus: () => null,
  Route: () => null,
  Map: () => null,
  ZoomOut: () => null,
  ZoomIn: () => null,
  Maximize: () => null,
  Pause: () => null,
}));

// Only the sizes are synthetic. Let RN Web's onLayout and the real library
// decide when to move the list out of the selected document's way.
const observed = new Map<Element, () => void>();
class LayoutObserver {
  constructor(private callback: (entries: { target: Element }[]) => void) {}
  observe(target: Element) {
    observed.set(target, () => this.callback([{ target }]));
  }
  unobserve(target: Element) {
    observed.delete(target);
  }
}
async function resize(width: number) {
  const pane = screen.getByTestId("architectural-view-library");
  Object.defineProperties(pane, {
    offsetWidth: { configurable: true, value: width },
    offsetHeight: { configurable: true, value: 420 },
  });
  await act(async () => {
    observed.get(pane)!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", LayoutObserver);
});
afterEach(() => {
  cleanup();
  observed.clear();
  readLibrary.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

test("keeps the empty library and its actions visible in compact panes", async () => {
  readLibrary.mockReturnValue({ data: { ...library, views: [], drafts: [] } });
  const props: React.ComponentProps<typeof ViewLibrary> = {
    active: true,
    scope: { hostId: "fixture", target: { kind: "project", id: "fixture" } },
    workspaceId: "",
    workspaces: [],
    destination: { reference: { kind: "root", id: "architecture" } },
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ViewLibrary {...props} />
    </QueryClientProvider>,
  );
  await resize(320);
  expect(screen.getByText("No linked Views")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear source filter" }));
  expect(screen.getByText("No Views yet")).toBeTruthy();
  expect(screen.getByRole("button", { name: "New View" })).toBeTruthy();
  expect(screen.queryByTestId("architectural-view-list")).toBeNull();
  expect(call).not.toHaveBeenCalled();
});

test.each(["published", "draft"] as const)(
  "keeps the %s preview mounted and its tools reachable across pane sizes",
  async (kind) => {
    const props: React.ComponentProps<typeof ViewLibrary> = {
      active: true,
      scope: { hostId: "fixture", target: { kind: "project", id: "fixture" } },
      workspaceId: "",
      workspaces: [],
      destination: {
        identity: { viewId: "fixture", origin },
        selection: kind === "draft" ? { kind, draftId: "retained" } : { kind },
      },
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ViewLibrary {...props} />
      </QueryClientProvider>,
    );
    const guest = await screen.findByTestId("fixture-frame");
    const { channel, onMessage } = await waitFor(() => {
      if (!frame) throw new Error("View frame transport has not connected");
      return frame;
    });
    const tools = screen.getByTestId("architectural-view-toolbar");
    expect(tools.style.flexWrap).toBe("wrap");
    expect(tools.style.minHeight).toBe("36px");
    const toolbar = within(tools);
    expect(toolbar.getByText("Diagram")).toBeTruthy();
    const scroll = screen.getByTestId("architectural-view-header");
    expect(scroll.style.maxHeight).toBe("45%");
    const header = within(scroll);
    for (const label of kind === "draft"
      ? ["Publish", "Discard", "Review saved draft", "Source and draft actions"]
      : ["Update View", "Remove", "Revisions"]) {
      expect(header.getByRole("button", { name: label })).toBeTruthy();
    }
    expect(guest.parentElement?.style.minHeight).toBe("0px");
    const drawer = header.getByRole("button", {
      name: kind === "draft" ? "Source and draft actions" : "Revisions",
    });
    expect(drawer.getAttribute("aria-expanded")).toBe("false");
    if (kind === "draft") {
      fireEvent.click(drawer);
      expect(header.getByLabelText("JSON specification")).toBeTruthy();
      fireEvent.click(drawer);
      expect(header.queryByLabelText("JSON specification")).toBeNull();
      expect(screen.getByTestId("fixture-frame")).toBe(guest);
    }
    for (const id of ["architectural-view-heading", "architectural-view-renderer"]) {
      const { style } = screen.getByTestId(id);
      expect(style.paddingLeft).toBe("16px");
      expect(style.paddingRight).toBe("16px");
    }
    act(() => {
      onMessage(
        INTERACTIVE_VIEW_MESSAGE_PREFIX +
          JSON.stringify({
            channel,
            type: "ready",
            state: {
              scale: 1,
              components: kind === "draft" ? 1 : 2,
              relationships: kind === "draft" ? 0 : 1,
              motion: kind === "draft" ? "live" : null,
              finderOpen: false,
              lensOpen: false,
              routeOpen: false,
              mapOpen: false,
              guideOpen: false,
            },
          }),
      );
    });
    expect(
      await screen.findByText(
        kind === "draft"
          ? "100% · 1 component · 0 relationships"
          : "100% · 2 components · 1 relationship",
      ),
    ).toBeTruthy();
    const explore = within(toolbar.getByRole("group", { name: "Explore diagram" }));
    for (const name of ["Find", "Semantic lens", "Trace route", "Overview map", "Diagram guide"]) {
      expect(explore.getByRole("button", { name })).toBeTruthy();
    }
    const zoom = within(toolbar.getByRole("group", { name: "Zoom and fit" }));
    for (const name of ["Zoom out", "Zoom in", "Fit view"])
      expect(zoom.getByRole("button", { name })).toBeTruthy();
    expect(toolbar.getByRole("button", { name: "Export diagram" })).toBeTruthy();
    expect(!!toolbar.queryByRole("button", { name: "Pause motion" })).toBe(kind === "draft");
    const navigator = screen.getByTestId("architectural-view-list");
    const list = within(navigator);
    const search = list.getByLabelText("Search Views") as HTMLInputElement;
    const selectedTitle = kind === "draft" ? draft.title : view.title;
    expect(list.getByText("1 published · 1 draft")).toBeTruthy();
    fireEvent.change(search, { target: { value: selectedTitle } });
    for (const width of [800, 600, 599, 320, 800]) {
      await resize(width);
      expect(screen.getByTestId("architectural-view-list")).toBe(navigator);
      expect(!!list.queryByRole("button", { name: selectedTitle })).toBe(width >= 600);
      expect(search.value).toBe(selectedTitle);
      expect(!!screen.queryByRole("button", { name: "Views" })).toBe(width < 600);
      expect(screen.getByTestId("fixture-frame")).toBe(guest);
      expect(frame?.channel).toBe(channel);
    }
    fireEvent.click(zoom.getByRole("button", { name: "Fit view" }));
    expect(commands).toHaveBeenLastCalledWith(
      expect.objectContaining({ command: { type: "fit" } }),
    );
    await resize(320);
    fireEvent.click(screen.getByRole("button", { name: "Views" }));
    expect(list.getByLabelText("Search Views")).toBe(search);
    expect(screen.queryByTestId("fixture-frame")).toBeNull();
    expect(list.queryByRole("button", { name: "Previous" })).toBeNull();
    expect(list.queryByRole("button", { name: "Next" })).toBeNull();
    fireEvent.change(search, { target: { value: "sequence" } });
    fireEvent.click(list.getByRole("button", { name: "Clear View search" }));
    expect(search.value).toBe("");
    for (const name of [view.title, draft.title]) {
      expect(list.getByRole("button", { name })).toBeTruthy();
    }
    expect(call).not.toHaveBeenCalled();
  },
);
