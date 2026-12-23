/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { subscribeToTestPlugin } from "@/otto/plugin-test-fixture";
import { PluginRpcProvider } from "@getpaseo/plugin/client/host";
import {
  readContextSourceFile,
  readContextAgents,
  readContextPreview,
  readContextReport,
  type ContextReport,
} from "@getpaseo/plugin/otto/context-management";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RetainedPanel } from "@/components/retained-panel";
import { SettingsRow, SettingsSelect } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { lightTheme as screenTheme } from "@/styles/theme";
import { ContextLayout } from "./layout";
import { ContextControls } from "./report-view";

vi.mock("@getpaseo/plugin/client", async (original) => ({
  ...(await original<typeof import("@getpaseo/plugin/client")>()),
  usePaseo: () => ({ workspaces: { list: async () => ({ entries: [{ id: "fixture" }] }) } }),
}));
vi.mock("@/components/ui/pane-content-toolbar", () => ({
  ToolbarButton: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress(): void;
    disabled?: boolean;
  }) => <button type="button" aria-label={label} onClick={onPress} disabled={disabled} />,
}));
vi.mock("@/attachments/service", async (original) => ({
  ...(await original<typeof import("@/attachments/service")>()),
  garbageCollectAttachments: async () => {},
}));
vi.mock("@/runtime/host-features", () => ({ useHostFeature: () => true }));
vi.mock("@/runtime/host-runtime", () => ({
  getHostRuntimeStore: () => ({ getHosts: () => [], subscribeHostList: () => () => {} }),
}));
vi.mock("@/agent-profiles", () => ({ useAgentProfiles: () => ({ profiles: [] }) }));
vi.mock("@/components/diff-viewer", () => ({ DiffViewer: () => null }));
vi.mock("../knowledge/review-model-picker", () => ({ ReviewModelPicker: () => null }));
vi.mock("../ui/feature-browser", () => ({
  FeatureScopeSelect: () => null,
  FeatureListRow: ({ label, onPress }: { label: string; onPress(): void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
  featureBrowserStyles: {},
}));
vi.mock("react-native-unistyles", async (original) => {
  const { lightTheme } = await import("@/styles/theme");
  return {
    ...(await original<typeof import("react-native-unistyles")>()),
    StyleSheet: {
      create: (styles: unknown) => (typeof styles === "function" ? styles(lightTheme) : styles),
    },
  };
});
vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/resize-handle", () => ({
  ResizeHandle: ({ testID }: { testID: string }) => <div data-testid={testID} />,
}));
vi.mock("@/components/ui/dropdown-menu", async () => {
  const { MenuRoot, MenuTrigger } = await import("@/components/ui/menu/menu-root");
  return {
    DropdownMenu: MenuRoot,
    DropdownMenuTrigger: MenuTrigger,
    DropdownMenuContent: () => null,
  };
});
vi.mock("@/components/settings/headings/settings-info-tip", () => ({
  SettingsInfoTip: () => null,
}));
vi.mock("@/components/ui/switch", () => ({
  Switch: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
    <button type="button" role="switch" aria-label={accessibilityLabel} />
  ),
}));

// jsdom has no layout engine. Supply only the browser's border boxes and
// notifications. RN Web owns observation, deferred UIManager.measure and onLayout.
const observed = new Map<HTMLElement, () => void>();
class ResizeObserverFixture {
  constructor(private callback: (entries: { target: HTMLElement }[]) => void) {}
  observe(target: HTMLElement) {
    observed.set(target, () => this.callback([{ target }]));
  }
  unobserve(target: HTMLElement) {
    observed.delete(target);
  }
}
async function resize(element: HTMLElement, width: number, height: number) {
  Object.defineProperties(element, {
    offsetWidth: { configurable: true, value: width },
    offsetHeight: { configurable: true, value: height },
  });
  await act(async () => {
    observed.get(element)!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", ResizeObserverFixture);
});
afterEach(() => {
  cleanup();
  observed.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const report: ContextReport = {
  revision: "one",
  workspaceId: "fixture",
  provider: "fixture",
  capturedAt: "now",
  agentId: null,
  windowTokens: 200000,
  fixedTokens: 1,
  workingRoom: 199999,
  sharePercent: 0,
  severity: "ok",
  preparedRequest: null,
  categories: [],
  findings: [],
  edges: [],
  nodes: [
    {
      id: "n",
      label: "AGENTS.md",
      revision: "one",
      scope: "project",
      costClass: "fixed",
      characters: 3,
      estimatedTokens: 1,
      editable: false,
    },
  ],
};
async function invoke(method: string) {
  if (method === readContextPreview.name)
    return {
      ok: true,
      value: {
        revision: report.revision,
        label: "Project instructions",
        text: "First file opened automatically",
      },
    };
  if (method === readContextSourceFile.name)
    return {
      ok: true,
      value: { label: "AGENTS.md", text: "Current instructions", writable: true, revision: "one" },
    };
  if (method === readContextAgents.name) return { ok: true, value: [] };
  if (method === readContextReport.name) return { ok: true, value: report };
  throw new Error("Unexpected RPC " + method);
}
async function standalone() {
  const { ContextManagementScreen } = await import("../knowledge/bridge");
  const cache = new QueryClient();
  const props = {
    host: { id: "host", label: "Fixture" },
    layout: { platform: "web", compact: false },
    theme: screenTheme,
    params: { workspaceId: "fixture" },
    active: true,
  } as const;
  const surface = (active: boolean) => (
    <QueryClientProvider client={cache}>
      <PluginRpcProvider invoke={invoke} subscribe={subscribeToTestPlugin}>
        <RetainedPanel active={active}>
          <ContextManagementScreen {...props} openScreen={vi.fn()} />
        </RetainedPanel>
      </PluginRpcProvider>
    </QueryClientProvider>
  );
  const view = render(surface(true));
  await screen.findByText("AGENTS.md", {}, { timeout: 5000 });
  expect(screen.getByRole("button", { name: "Profile: Everyone" })).toBeTruthy();
  const sidebar = screen.getByTestId("context-reading-sidebar");
  const split = sidebar.parentElement!;
  const frame = screen.getByTestId("context-report-frame");
  return { sidebar, split, frame, retain: (active: boolean) => view.rerender(surface(active)) };
}

it("measures the mounted standalone screen across narrow, parked and restored layouts", async () => {
  const { frame, split, sidebar, retain } = await standalone();
  await resize(frame, 768, 508);
  await resize(split, 736, 460);
  expect(sidebar.style.width).toBe("360px");
  expect(await screen.findByText("First file opened automatically")).toBeTruthy();
  expect(screen.queryByText("Composer context warnings")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Inspection options" }));
  expect(sidebar.textContent).toContain("Composer context warnings");
  expect(sidebar.textContent).toContain("Issues");
  expect(screen.queryByTestId("context-summary-splitter")).toBeNull();
  retain(false);
  await resize(frame, 480, 0);
  await resize(split, 0, 0);
  retain(true);
  expect(screen.getByTestId("context-reading-sidebar")).toBe(sidebar);
  expect(sidebar.style.width).toBe("360px");
  await resize(frame, 488, 508);
  expect(screen.queryByTestId("context-reading-splitter")).toBeNull();
  expect(screen.queryByTestId("context-source-preview")).toBeNull();
  fireEvent.click(screen.getByText("AGENTS.md"));
  expect(await screen.findByText("First file opened automatically")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Compact with AI" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Refresh context" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Back to context" }));
  expect(screen.getByText("AGENTS.md")).toBeTruthy();
  await resize(frame, 768, 508);
  expect(screen.getByTestId("context-reading-splitter")).toBeTruthy();
});

it("keeps the source editor open when a desktop reader narrows and expands", async () => {
  const { frame, split } = await standalone();
  await resize(frame, 900, 700);
  await resize(split, 870, 650);
  expect(await screen.findByText("First file opened automatically")).toBeTruthy();
  fireEvent.click(screen.getByText("Current source"));
  expect(await screen.findByText("Save source")).toBeTruthy();
  await resize(frame, 390, 650);
  expect(screen.getByText("Back to context")).toBeTruthy();
  expect(screen.getByText("Save source")).toBeTruthy();
  await resize(frame, 900, 700);
  expect(screen.getByText("Save source")).toBeTruthy();
});
it("keeps the active Issues view mounted as write feedback changes the available height", async () => {
  const { frame, split } = await standalone();
  await resize(frame, 1198, 808);
  await resize(split, 1166, 668);
  await resize(screen.getByTestId("context-reading-controls"), 380, 360);
  expect(screen.getByTestId("context-summary-splitter")).toBeTruthy();
  const tabs = screen.getByTestId("context-view-tabs");
  fireEvent.click(screen.getByText("Issues"));
  await resize(split, 1166, 610);
  expect(screen.queryByTestId("context-summary-splitter")).toBeNull();
  expect(screen.getByTestId("context-view-tabs")).toBe(tabs);
  await resize(split, 1166, 668);
  expect(screen.getByTestId("context-view-tabs")).toBe(tabs);
});
it("does not put a divider through the controls when the CSS layout is taller than a capture", async () => {
  const { frame, split, sidebar } = await standalone();
  await resize(frame, 1198, 808);
  await resize(split, 1166, 760);
  expect(parseFloat(sidebar.style.width)).toBe(396);
  const controls = () => screen.getByTestId("context-reading-controls");
  fireEvent.click(screen.getByRole("button", { name: "Inspection options" }));
  expect(controls().textContent).toContain("Dismissals last eight hours");
  await resize(controls(), 500, 420);
  expect(
    parseFloat(screen.getByTestId("context-reading-summary").style.height),
  ).toBeGreaterThanOrEqual(420);
  await resize(controls(), 500, 610);
  expect(screen.queryByTestId("context-summary-splitter")).toBeNull();
  expect(sidebar.textContent).toContain("Issues");
  await resize(controls(), 500, 350);
  expect(screen.getByTestId("context-summary-splitter")).toBeTruthy();
  await resize(split, 992, 614);
  expect(screen.queryByTestId("context-summary-splitter")).toBeNull();
});

it.each([false, true])(
  "wraps actions and values only in Context controls and keeps the full warning (compact: %s)",
  (compact) => {
    const label = "Current Otto instructions (not sent)";
    const options = [{ value: "", label }];
    const panes = {
      summary: null,
      header: (
        <ContextControls
          active={false}
          options={options}
          agentId=""
          windows={[{ value: "200000", label: "200,000 tokens" }]}
          windowTokens="200000"
          busy={false}
          fetching={false}
          chooseAgent={vi.fn()}
          chooseWindow={vi.fn()}
          refresh={vi.fn()}
        />
      ),
      tree: (
        <SettingsRow label="Missing reference" testID="issue">
          <Button variant="outline" size="sm">
            Inspect issue
          </Button>
        </SettingsRow>
      ),
      detail: (
        <SettingsSelect
          label="Another selector"
          options={[{ value: "", label: "Ordinary value" }]}
          value=""
          onValueChange={vi.fn()}
        />
      ),
    };
    render(<ContextLayout compact={compact} {...panes} />);
    fireEvent.click(screen.getByRole("button", { name: "Inspection options" }));
    expect(getComputedStyle(screen.getByTestId("issue")).flexWrap).toBe("wrap");
    const action = screen.getByRole("button", { name: "Inspect issue" });
    // Intrinsic actions keep their content width. The wrapping row bounds their container.
    const actionSlot = getComputedStyle(action.parentElement!);
    expect(actionSlot.flexGrow).toBe("0");
    expect(actionSlot.maxWidth).toBe("100%");
    expect(getComputedStyle(action).flexShrink).toBe("0");
    expect(getComputedStyle(screen.getByText(label)).whiteSpace).toBe("pre-wrap");
    expect(
      screen.getByRole("button", { name: "Window for budget estimate: 200,000 tokens" })
        .textContent,
    ).toContain("200K");
    expect(getComputedStyle(screen.getByText("Ordinary value")).whiteSpace).toBe("nowrap");
    const toggle = screen.getByRole("switch", { name: "Composer context warnings" });
    const hint = screen.getByText(
      /Warn when fixed instructions.*unless severity or size changes\./,
    );
    expect(toggle.parentElement?.parentElement?.contains(hint)).toBe(false);
    expect(getComputedStyle(hint).fontSize).toBe("14px");
  },
);
