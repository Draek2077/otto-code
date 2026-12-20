/** @vitest-environment jsdom */
import React from "react";
import { workspaceRef } from "@/workspace/ref";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RetainedPanelActivity } from "@/components/retained-panel";
import { AgentConversationPanel, agentPanelRegistration } from "@/panels/agent-panel";
import { registerPanel } from "@/panels/panel-registry";
import { buildWorkspacePaneContentModel } from "@/screens/workspace/workspace-pane-content";
import { WorkspacePanelHost } from "@/screens/workspace/workspace-panel-host";
import type { WorkspaceTabDescriptor } from "@/screens/workspace/workspace-tabs-types";
import { VisualizerChatBackdrop } from "./chat-backdrop";
import { visualizerChatViewport } from "./chat-bridge";
import { VisualizerPipFrame } from "./pip-frame.web";
import { visualizerPreferenceDefaults, type VisualizerPreferences } from "./preferences";
import { VisualizerToolbar } from "./toolbar";
import { VisualizerWindowHost } from "./window-host";

// Keep both real pane providers and AgentConversationPanel. Replace the live
// session subtree below AgentPanel with an answer in its real chat viewport.
vi.mock("@/constants/platform", async (original) => ({
  ...(await original<typeof import("@/constants/platform")>()),
  isDev: true,
}));
registerPanel(agentPanelRegistration);
vi.mock("@/workspace/open-in-file-manager/outside-folder", () => ({
  useOpenOutsideWorkspaceFolder: () => vi.fn(),
}));
vi.mock("@/otto/architectural-views/chat-bridge", () => ({
  ArchitecturalChatBoundary: (props: {
    serverId: string;
    workspaceId: string;
    agentId: string;
  }) => (
    <VisualizerChatBackdrop>
      {visualizerChatViewport({ ...props, children: <div>Answer in {props.agentId}</div> })}
    </VisualizerChatBackdrop>
  ),
}));
vi.mock("@/hooks/use-settings", () => ({
  useSettings: (select: (settings: VisualizerPreferences) => unknown) => select(smallPip),
  useAppSettings: () => ({ settings: smallPip, updateSettings: save }),
}));
vi.mock("@/runtime/host-runtime", () => ({
  getHostRuntimeStore: () => ({ getHosts: () => [], subscribeHostList: () => () => {} }),
}));
vi.mock("@/stores/draft-store", () => ({}));
// The pane is mounted in a JS DOM window without a native navigation container.
vi.mock("expo-router/react-navigation", () => ({
  NavigationContext: React.createContext(null),
  NavigationRouteContext: React.createContext(null),
  useIsFocused: () => true,
}));
vi.mock("@/stores/navigation-active-workspace-store", () => ({
  useActiveWorkspaceSelection: () => selected,
  navigateToLastWorkspace: vi.fn(),
}));
vi.mock("./background-retention", () => ({ retainVisualizerBackgrounds: () => {} }));
vi.mock("./actions", () => ({ openVisualizerPlacement: vi.fn() }));
vi.mock("@/composer/draft/workspace-tab", () => ({}));
vi.mock("@/composer", () => ({}));
vi.mock("@/agent-stream/view", () => ({}));
vi.mock("@/panels/agent-tracks", () => ({}));
vi.mock("@/plugins", () => ({}));
vi.mock("./use-renderer-visible", () => ({ useVisualizerRendererVisible: () => true }));
vi.mock("./background-controls", () => ({ VisualizerBackgroundControls: () => null }));
vi.mock("./guest", () => ({ VisualizerGuest: () => <div data-testid="guest" /> }));
vi.mock("lucide-react-native", async (original) => ({
  ...(await original<typeof import("lucide-react-native")>()),
  Focus: () => null,
  Volume2: () => null,
  VolumeX: () => null,
  Expand: () => null,
  PictureInPicture2: () => null,
  Square: () => null,
  Play: () => null,
}));
vi.mock("@/components/ui/select-field", () => ({ SelectField: () => null }));
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: React.PropsWithChildren) => children,
  DropdownMenuContent: ({ children }: React.PropsWithChildren) => children,
  DropdownMenuTrigger: ({
    children,
    accessibilityLabel,
  }: React.PropsWithChildren<{ accessibilityLabel: string }>) => (
    <button type="button" aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
  DropdownMenuItem: ({ children, onSelect }: React.PropsWithChildren<{ onSelect: () => void }>) => (
    <button type="button" onClick={onSelect}>
      {children}
    </button>
  ),
}));

// jsdom supplies no layout. Give the chat a synthetic viewport, and inspect
// the real window portal and the space reserved by the conversation flex item.
const observed = new Map<Element, () => void>();
class ResizeObserverFixture {
  constructor(private update: () => void) {}
  observe(node: Element) {
    observed.set(node, this.update);
  }
  unobserve(node: Element) {
    if (observed.get(node) === this.update) observed.delete(node);
  }
  disconnect() {
    for (const [node, update] of observed) if (update === this.update) observed.delete(node);
  }
}
const scope = { serverId: "host", workspaceId: "workspace" };
let selected: typeof scope | null = null;
const save = vi.fn();
const fit = vi.fn();
function rect(left = 0, top = 0, width = 0, height = 0): DOMRect {
  return {
    left,
    top,
    x: left,
    y: top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({ left, top, width, height }),
  };
}
const chat = (left: number, width: number, height = 440) => rect(left, 80, width, height);
let bounds: DOMRect;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("innerWidth", 1024);
  vi.stubGlobal("innerHeight", 662);
  vi.stubGlobal("ResizeObserver", ResizeObserverFixture);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return this.dataset.testid === "chat-visualizer-viewport" ? bounds : rect();
    },
  );
});
afterEach(() => {
  cleanup();
  observed.clear();
  selected = null;
  save.mockClear();
  fit.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function buildChat(tab: WorkspaceTabDescriptor, workspaceId: string) {
  return buildWorkspacePaneContentModel({
    tab,
    workspace: workspaceRef(scope.serverId, workspaceId),
    host: "main",
    onOpenTab: vi.fn(),
    onOpenPreferredTarget: vi.fn(),
    onCloseCurrentTab: vi.fn(),
    onRetargetCurrentTab: vi.fn(),
    onSetCurrentTabState: vi.fn(),
    onOpenWorkspaceFile: vi.fn(),
    onOpenImportSheet: vi.fn(),
  });
}
function Chat({
  active = true,
  workspaceId = scope.workspaceId,
  focused = true,
  name,
}: {
  active?: boolean;
  workspaceId?: string;
  focused?: boolean;
  name?: string;
}) {
  const agentId = name ?? workspaceId;
  const tabs: WorkspaceTabDescriptor[] = [
    {
      key: agentId,
      kind: "agent",
      tabId: agentId,
      target: { kind: "agent", agentId },
    },
  ];
  const build = React.useCallback(
    ({ tab }: { tab: WorkspaceTabDescriptor }) => buildChat(tab, workspaceId),
    [workspaceId],
  );
  return (
    <RetainedPanelActivity active={active}>
      <WorkspacePanelHost
        paneId="main"
        workspace={workspaceRef(scope.serverId, workspaceId)}
        activeTabId={agentId}
        tabs={tabs}
        isWorkspaceFocused
        isPaneFocused={focused}
        buildPaneContentModel={build}
      />
    </RetainedPanelActivity>
  );
}
const smallPip = { ...visualizerPreferenceDefaults, visualizerPipOpen: true };
const mediumPip: VisualizerPreferences = { ...smallPip, visualizerPipSize: "medium" };
function Graph({ medium = false, shown = true }) {
  const preferences = medium ? mediumPip : smallPip;
  return (
    <VisualizerPipFrame {...scope} shown={shown} save={save} preferences={preferences}>
      <div data-testid="live-graph">
        <VisualizerToolbar
          compact
          sessions={[]}
          selectedId={null}
          follow
          preferences={preferences}
          canDemo={false}
          demo={false}
          opening={false}
          choose={vi.fn()}
          pin={vi.fn()}
          fit={fit}
          toggleDemo={vi.fn()}
          save={save}
          changePlacement={vi.fn()}
          expand={vi.fn()}
          close={vi.fn()}
        />
      </div>
    </VisualizerPipFrame>
  );
}
function graphBox() {
  const { left, top, width, height } = screen.getByTestId("visualizer-window-pip").style;
  return rect(parseFloat(left), parseFloat(top), parseFloat(width), parseFloat(height));
}
function answerBox(name = "workspace") {
  const style = screen.getByText(`Answer in ${name}`).parentElement!.style;
  const right = parseFloat(style.marginRight) || 0;
  const top = parseFloat(style.marginTop) || 0;
  return rect(bounds.left, bounds.top + top, bounds.width - right, bounds.height - top);
}
function expectClear() {
  const graph = graphBox();
  const answer = answerBox();
  expect(graph.width).toBeGreaterThan(0);
  expect(graph.height).toBeGreaterThan(0);
  expect(graph.right).toBeLessThanOrEqual(bounds.right);
  expect(graph.left).toBeGreaterThanOrEqual(bounds.left);
  expect(graph.bottom).toBeLessThanOrEqual(bounds.bottom);
  expect(graph.left >= answer.right || graph.bottom <= answer.top).toBe(true);
  expect(graph.top).toBeGreaterThanOrEqual(bounds.top);
  expect(answer.width).toBeGreaterThanOrEqual(Math.min(400, bounds.width));
  expect(answer.height).toBeGreaterThanOrEqual(bounds.height / 2);
}

it("opens and reopens a workspace with the live window host outside the agent's pane providers", async () => {
  bounds = chat(320, 704);
  function App() {
    return (
      <React.StrictMode>
        {selected ? <Chat /> : <div>Home</div>}
        <VisualizerWindowHost />
      </React.StrictMode>
    );
  }
  const view = render(<App />);
  expect(screen.queryByTestId("visualizer-window-pip")).toBeNull();
  for (let i = 0; i < 2; i++) {
    selected = scope;
    view.rerender(<App />);
    await screen.findByTestId("guest");
    expectClear();
    expect(screen.getAllByTestId("guest")).toHaveLength(1);
    selected = null;
    view.rerender(<App />);
    expect(screen.queryByTestId("visualizer-window-pip")).toBeNull();
  }
});

it.each([
  ["closed", chat(320, 704)],
  ["open", chat(0, 704)],
] as const)("keeps the answer and Changes clear at 1024×662 with Explorer %s", (_, viewport) => {
  bounds = viewport;
  render(
    <>
      <Chat />
      <Graph />
    </>,
  );
  expectClear();
  expect(save).not.toHaveBeenCalled();
});

it("follows a same-width sidebar swap and stacks on resize without replacing the guest or reader", () => {
  bounds = chat(320, 704);
  const view = render(
    <section>
      <Chat />
      <Graph />
    </section>,
  );
  const graph = screen.getByTestId("live-graph");
  const answer = screen.getByText("Answer in workspace");
  const root = screen.getByTestId("chat-visualizer-viewport");
  expect(graphBox().left - answerBox().right).toBe(8);
  bounds = chat(0, 704);
  act(() => observed.get(root.parentElement!)!());
  expectClear();
  expect(graphBox().right).toBe(696);
  bounds = chat(0, 400, 300);
  act(() => observed.get(root)!());
  expectClear();
  expect(answerBox().width).toBe(400);
  expect(answerBox().top - graphBox().bottom).toBe(8);
  expect(graphBox().left).toBe(60);
  view.rerender(
    <section>
      <Chat />
      <Graph medium />
    </section>,
  );
  expectClear();
  expect(graphBox().width).toBe(384);
  bounds = chat(0, 960);
  fireEvent(window, new Event("resize"));
  expectClear();
  expect(graphBox().width).toBe(420);
  expect(graphBox().height).toBe(280);
  expect(screen.getByTestId("live-graph")).toBe(graph);
  expect(screen.getByText("Answer in workspace")).toBe(answer);
  expect(save).not.toHaveBeenCalled();
});

it("limits the inset to the visible chat in the active workspace and releases it on hide or close", () => {
  bounds = chat(100, 810);
  const view = render(
    <>
      <Chat workspaceId="other" />
      <Chat name="split" focused={false} />
      <Chat />
      <Graph />
    </>,
  );
  expectClear();
  expect(answerBox("other").width).toBe(810);
  expect(answerBox("split").width).toBe(810);
  view.rerender(
    <>
      <Chat workspaceId="other" />
      <Chat name="split" />
      <Chat active={false} />
      <Graph />
    </>,
  );
  expect(answerBox("split").right).toBeLessThan(graphBox().left);
  expect(answerBox().width).toBe(810);
  view.rerender(
    <>
      <Chat workspaceId="other" />
      <Chat name="split" active={false} />
      <Chat active={false} />
      <Graph />
    </>,
  );
  expect(graphBox().right).toBe(1024);
  expect(answerBox("other").width).toBe(810);
  view.rerender(
    <>
      <Chat />
      <Graph shown={false} />
    </>,
  );
  expect(answerBox().width).toBe(810);
  view.rerender(
    <>
      <Chat />
      <Graph />
    </>,
  );
  expectClear();
  view.rerender(<Chat />);
  expect(answerBox().width).toBe(810);
  expect(observed.size).toBe(0);
});

it("waits for a measurable compact chat and ignores late measurements after dismissal", () => {
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("innerHeight", 460);
  bounds = rect();
  const view = render(
    <>
      <Chat />
      <Graph medium />
    </>,
  );
  const measure = observed.get(screen.getByTestId("chat-visualizer-viewport"))!;
  expect(graphBox().width).toBe(374);
  bounds = chat(0, 390, 180);
  act(measure);
  expectClear();
  expect(graphBox().height).toBe(60);
  expect(graphBox().left).toBe(8);
  view.rerender(<Chat />);
  act(measure);
  expect(answerBox().height).toBe(180);
  expect(save).not.toHaveBeenCalled();
});

it("keeps grouped controls clickable, allows deliberate dragging and restores the dock from options", () => {
  bounds = chat(320, 704);
  render(
    <>
      <Chat />
      <Graph />
    </>,
  );
  const pip = screen.getByTestId("visualizer-window-pip");
  const button = (name: string) => screen.getByRole("button", { name });
  const capture = vi.fn();
  Object.assign(pip, { setPointerCapture: capture, hasPointerCapture: () => false });
  const pointer = (target: HTMLElement, type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
    Object.defineProperty(event, "pointerId", { value: 1 });
    fireEvent(target, event);
  };
  const zoom = button("Zoom to fit");
  expect(zoom.parentElement).toBe(button("Pin current chat").parentElement);
  expect(button("Mute graph effects").parentElement).toBe(zoom.parentElement);
  const options = button("Picture-in-picture options");
  expect(options.parentElement).toBe(button("Open Visualizer tab").parentElement);
  expect(options.parentElement).toBe(button("Close Visualizer").parentElement);
  expect(options.parentElement).not.toBe(zoom.parentElement);
  pointer(zoom, "pointerdown", 900, 100);
  fireEvent.click(zoom);
  expect(capture).not.toHaveBeenCalled();
  expect(fit).toHaveBeenCalledOnce();
  pointer(pip, "pointerdown", 900, 230);
  pointer(pip, "pointerup", 900, 230);
  pointer(pip, "pointerdown", 900, 230);
  pointer(pip, "pointermove", 820, 170);
  pointer(pip, "pointercancel", 820, 170);
  expectClear();
  expect(save).not.toHaveBeenCalled();
  const start = graphBox();
  pointer(pip, "pointerdown", 900, 230);
  pointer(pip, "pointermove", 820, 170);
  pointer(pip, "pointerup", 820, 170);
  expect(graphBox().left).toBe(start.left - 80);
  expect(graphBox().top).toBe(start.top - 60);
  expect(answerBox().width).toBe(bounds.width);
  expect(save).toHaveBeenCalledOnce();
  vi.stubGlobal("innerWidth", 1184);
  fireEvent(window, new Event("resize"));
  expect(graphBox().left).toBe(start.left - 80 + 160);
  fireEvent.click(button("Dock in chat"));
  expectClear();
  expect(save).toHaveBeenCalledOnce();
});

it("mounts the registered agent after the development pane provider module is re-evaluated", async () => {
  bounds = chat(320, 704);
  const content = buildChat(
    {
      key: "existing",
      tabId: "existing",
      kind: "agent",
      target: { kind: "agent", agentId: "workspace" },
    },
    scope.workspaceId,
  );
  vi.resetModules();
  const { WorkspacePaneContent } = await import("@/screens/workspace/workspace-pane-content");
  const { VisualizerPipFrame: ReloadedFrame } = await import("./pip-frame.web");
  render(
    <>
      <WorkspacePaneContent content={content} isPaneFocused isWorkspaceFocused />
      <ReloadedFrame {...scope} shown save={save} preferences={smallPip}>
        <div>Graph</div>
      </ReloadedFrame>
    </>,
  );
  expectClear();
});

it("still rejects a conversation outside its pane provider", () => {
  expect(() => render(<AgentConversationPanel />)).toThrow("PaneContext is required");
});
