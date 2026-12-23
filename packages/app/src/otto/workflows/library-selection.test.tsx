/** @vitest-environment jsdom */
import React from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { ResizeHandleProps } from "@/components/resize-handle";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PluginRpcProvider } from "@getpaseo/plugin/client/host";
import {
  workflowList,
  workflowRead,
  workflowWatch,
  workflowRefKey,
  type WorkflowEntry,
} from "@getpaseo/plugin/otto/workflows";
import { lightTheme } from "@/styles/theme";
import { useIsCompactFormFactor } from "@/constants/layout";
import { confirmDialog } from "@/utils/confirm-dialog";
import { WorkflowsScreen } from "./screen";
import { deferred, entry, scope } from "./test-fixtures";
import { workflowDrafts } from "./draft-store";

const { usePaseo } = vi.hoisted(() => ({ usePaseo: vi.fn() }));
vi.mock("@getpaseo/plugin/client", async (original) => ({
  ...(await original<typeof import("@getpaseo/plugin/client")>()),
  usePaseo,
}));
vi.mock("@/constants/layout", async (original) => ({
  ...(await original<typeof import("@/constants/layout")>()),
  useIsCompactFormFactor: vi.fn(),
}));
vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
    visible ? children : null,
}));
vi.mock("@/utils/confirm-dialog", () => ({ confirmDialog: vi.fn() }));
vi.mock("@/components/settings", () => ({
  SettingsSelect: function SettingsSelect({
    label,
    options,
    value,
    onValueChange,
  }: {
    label: string;
    options: { value: string; label: string }[];
    value: string;
    onValueChange(value: string): void;
  }) {
    const change = React.useCallback(
      (event: React.ChangeEvent<HTMLSelectElement>) => onValueChange(event.target.value),
      [onValueChange],
    );
    return (
      <select aria-label={label} value={value} onChange={change}>
        {options.map((row) => (
          <option key={row.value} value={row.value}>
            {row.label}
          </option>
        ))}
      </select>
    );
  },
}));
const { handle } = vi.hoisted(() => ({ handle: vi.fn((_props: ResizeHandleProps) => null) }));
vi.mock("@/components/resize-handle", () => ({ ResizeHandle: handle }));
vi.mock("@/components/ui/select-field", async () => {
  const { SettingsSelect } = await import("@/components/settings");
  return {
    SelectField: ({
      onChange,
      ...props
    }: {
      label: string;
      value: string;
      options: { value: string; label: string }[];
      onChange(value: string): void;
    }) => <SettingsSelect {...props} onValueChange={onChange} />,
  };
});
vi.mock("@/components/ui/pane-content-toolbar", () => ({
  ToolbarButton: ({ label, onPress }: { label: string; onPress(): void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("@/components/ui/dropdown-trigger", () => ({
  DropdownTrigger: ({ children }: { children: React.ReactNode }) => (
    <button type="button">{children}</button>
  ),
}));
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => children,
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => children,
  DropdownMenuItem: ({ children, onSelect }: { children: React.ReactNode; onSelect(): void }) => (
    <button type="button" role="menuitem" onClick={onSelect}>
      {children}
    </button>
  ),
  DropdownMenuSeparator: () => null,
}));
vi.mock("./settings", () => ({}));
vi.mock("./import", () => ({}));
vi.mock("./recovery", () => ({ Recovery: () => null }));
vi.mock("./seat-picker", () => ({ DraftSeat: () => null }));
vi.mock("./seat-options", () => ({ WorkflowSeatOptions: () => null }));
vi.mock("../knowledge/review-model-picker", () => ({ ReviewModelPicker: () => null }));
vi.mock("./graph-editor", () => ({ GraphEditor: () => null }));
vi.mock("./run-graph", () => ({}));
vi.mock("./template-preview", () => ({ TemplatePreview: () => null }));
vi.mock("@/components/ui/switch", () => ({ Switch: () => null }));

// Give RN Web a real layout callback without a browser layout engine.
const observed = new Map<HTMLElement, () => void>();
class LayoutObserver {
  constructor(private notify: (entries: { target: HTMLElement }[]) => void) {}
  observe(target: HTMLElement) {
    observed.set(target, () => this.notify([{ target }]));
  }
  unobserve(target: HTMLElement) {
    observed.delete(target);
  }
}
async function measure(host: HTMLElement, width: number) {
  Object.defineProperty(host, "offsetWidth", { configurable: true, value: width });
  await act(async () => {
    observed.get(host)!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("ResizeObserver", LayoutObserver);
  handle.mockClear();
  vi.mocked(useIsCompactFormFactor).mockReturnValue(false);
  vi.mocked(confirmDialog).mockReset().mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  observed.clear();
  vi.unstubAllGlobals();
});

const host = { id: scope.hostId, label: "Fixture" };
const layout = { platform: "web", compact: false } as const;
function fixture(entries: WorkflowEntry[] = [], link?: WorkflowEntry) {
  const owner = {
    projects: { list: async () => ({ projects: [] }) },
    workspaces: { list: async () => ({ entries: [] }) },
  };
  usePaseo.mockReturnValue(owner);
  const props = (projectId: string, active: boolean) => ({
    host,
    layout,
    theme: lightTheme,
    active,
    openScreen: vi.fn(),
    params: {
      projectHostId: scope.hostId,
      projectId,
      ...(link
        ? { runId: link.ref.id, location: link.ref.location, storeKey: link.ref.storeKey }
        : {}),
    },
  });
  const invoke = vi.fn(async (method: string, input: unknown) => {
    if (method === workflowWatch.name) return new Promise(() => {});
    if (method === workflowRead.name) {
      const key = workflowRefKey(workflowRead.input.parse(input));
      const value = entries.find((row) => workflowRefKey(row.ref) === key);
      if (!value) throw Error("Unexpected document read");
      return { ok: true, value };
    }
    if (method !== workflowList.name) throw Error("Unexpected Workflow operation " + method);
    const { kind, scope: requested, offset = 0 } = workflowList.input.parse(input);
    const items = entries
      .filter(
        ({ ref }) =>
          ref.scope.hostId === requested.hostId && ref.scope.projectId === requested.projectId,
      )
      .filter(({ ref }) =>
        kind === "definition" ? ref.kind === "ai" || ref.kind === "graph" : ref.kind === kind,
      )
      .map(({ ref, revision }) => ({
        ref,
        revision,
        title: "Saved " + ref.id,
        description: "",
        status: null,
        error: null,
        createdAt: "now",
        updatedAt: "now",
        workspaceId: null,
        conductorAgentId: null,
        agentCount: 0,
      }));
    const end = offset + 50;
    return {
      ok: true,
      value: {
        items: items.slice(offset, end),
        diagnostics: [],
        version: 1,
        nextOffset: items.length > end ? end : null,
      },
    };
  });
  const client = new QueryClient();
  const surface = (projectId: string, active = true) => (
    <QueryClientProvider client={client}>
      <PluginRpcProvider invoke={invoke} subscribe={vi.fn()}>
        <WorkflowsScreen {...props(projectId, active)} />
      </PluginRpcProvider>
    </QueryClientProvider>
  );
  const view = render(surface(scope.projectId));
  return {
    invoke,
    drafts: (projectId = scope.projectId) =>
      workflowDrafts(owner, { ...scope, projectId }, "library"),
    show: (projectId: string, active = true) => view.rerender(surface(projectId, active)),
  };
}
function filter(value: string) {
  fireEvent.change(screen.getByLabelText("Library"), { target: { value } });
}
function press(name: string) {
  if (name.startsWith("New ")) {
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    fireEvent.click(screen.getByRole("menuitem", { name }));
    return;
  }
  fireEvent.click(screen.getByRole("button", { name }));
}

async function discardDraft() {
  await act(async () => {
    press("Discard local draft");
  });
}
function pendingDiscard() {
  const dialog = deferred<boolean>();
  vi.mocked(confirmDialog).mockReturnValueOnce(dialog.promise);
  press("Discard local draft");
  return () => act(async () => dialog.resolve(true));
}

it("closes the reopened unsaved AI editor when its retained draft is discarded", async () => {
  const f = fixture();
  press("New AI Workflow");
  filter("run");
  press("Drafts");
  press("Open draft");
  expect(screen.getByLabelText<HTMLInputElement>("Workflow name").value).toBe("New AI Workflow");
  press("Drafts");
  await discardDraft();
  expect(confirmDialog).toHaveBeenCalledTimes(1);
  expect(f.drafts()).toHaveLength(0);
  expect(screen.queryByText("Open draft")).toBeNull();
  expect(screen.queryByLabelText("Workflow name")).toBeNull();
  await screen.findByText("No workflows yet");
  expect(screen.queryByTestId("workflow-library-detail")).toBeNull();
  expect(new Set(f.invoke.mock.calls.map(([method]) => method))).toEqual(
    new Set([workflowList.name, workflowWatch.name]),
  );
});

it("closes a directly created draft in compact mode even after its Document ID changes", async () => {
  vi.mocked(useIsCompactFormFactor).mockReturnValue(true);
  const f = fixture([entry()]);
  press("New AI Workflow");
  fireEvent.change(screen.getByLabelText("Document ID"), { target: { value: "example" } });
  press("Drafts");
  await discardDraft();
  expect(f.drafts()).toHaveLength(0);
  expect(screen.queryByLabelText("Document ID")).toBeNull();
  expect(screen.queryByText("Workflows library")).toBeNull();
  await screen.findByText("Saved example");
});

it("discards only the local edits to a saved definition and reopens the saved document", async () => {
  const f = fixture([entry()]);
  await screen.findByText("Saved example");
  press("Saved example");
  fireEvent.change(await screen.findByLabelText("Workflow name"), {
    target: { value: "Local title" },
  });
  press("Drafts");
  const [original] = f.drafts();
  vi.mocked(confirmDialog).mockResolvedValueOnce(false);
  await discardDraft();
  expect(f.drafts()[0]).toBe(original);
  expect(screen.getByLabelText<HTMLInputElement>("Workflow name").value).toBe("Local title");
  expect(screen.getByText("example · unsaved edits").textContent).toContain("unsaved edits");
  await discardDraft();
  expect(f.drafts()).toHaveLength(0);
  expect(screen.queryByLabelText("Workflow name")).toBeNull();
  press("Saved example");
  expect((await screen.findByLabelText<HTMLInputElement>("Workflow name")).value).toBe("Original");
  expect(f.drafts()[0]).not.toBe(original);
  expect(f.drafts()[0].getSnapshot().dirty).toBe(false);
  expect(new Set(f.invoke.mock.calls.map(([method]) => method))).toEqual(
    new Set([workflowList.name, workflowWatch.name, workflowRead.name]),
  );
});

it("preserves a newer selection with the same ID in a different store during confirmation", async () => {
  const first = entry();
  const other: WorkflowEntry = {
    ...first,
    ref: { ...first.ref, location: "host", storeKey: "other" },
  };
  const f = fixture([first, other]);
  const rows = await screen.findAllByRole("button", { name: "Saved example" });
  fireEvent.click(rows[0]);
  await screen.findByLabelText("Workflow name");
  press("Drafts");
  const confirm = pendingDiscard();
  fireEvent.click(rows[1]);
  fireEvent.change(await screen.findByLabelText("Workflow name"), {
    target: { value: "Keep this" },
  });
  const [, selected] = f.drafts();
  await confirm();
  expect(f.drafts()).toEqual([selected]);
  expect(selected.getSnapshot().origin?.ref).toEqual(other.ref);
  expect(screen.getByLabelText<HTMLInputElement>("Workflow name").value).toBe("Keep this");
});

it("ignores stale confirmation after changing projects, including the same saved ID", async () => {
  const first = entry();
  const second: WorkflowEntry = {
    ...first,
    ref: { ...first.ref, scope: { ...scope, projectId: "another" } },
  };
  const f = fixture([first, second]);
  await screen.findByText("Saved example");
  press("Saved example");
  fireEvent.change(await screen.findByLabelText("Workflow name"), {
    target: { value: "Project one" },
  });
  press("Drafts");
  const confirm = pendingDiscard();
  f.show("another");
  await screen.findByText("Saved example");
  press("Saved example");
  fireEvent.change(await screen.findByLabelText("Workflow name"), {
    target: { value: "Project two" },
  });
  await confirm();
  expect(f.drafts()[0].getSnapshot().document.value.title).toBe("Project one");
  expect(f.drafts("another")[0].getSnapshot().document.value.title).toBe("Project two");
  expect(screen.getByLabelText<HTMLInputElement>("Workflow name").value).toBe("Project two");
});

it("does not discard newer edits made while confirmation was pending", async () => {
  const f = fixture();
  press("New AI Workflow");
  press("Drafts");
  const confirm = pendingDiscard();
  fireEvent.change(screen.getByLabelText("Task for the conductor"), {
    target: { value: "Newer edit" },
  });
  await confirm();
  expect(f.drafts()).toHaveLength(1);
  expect(screen.getByLabelText<HTMLTextAreaElement>("Task for the conductor").value).toBe(
    "Newer edit",
  );
});

it("ignores a confirmation from before the library was hidden and restored", async () => {
  const f = fixture();
  press("New AI Workflow");
  press("Drafts");
  const [model] = f.drafts();
  const confirm = pendingDiscard();
  f.show(scope.projectId, false);
  f.show(scope.projectId);
  await confirm();
  expect(f.drafts()[0]).toBe(model);
  expect(screen.getByLabelText<HTMLInputElement>("Workflow name").value).toBe("New AI Workflow");
  await discardDraft();
  expect(f.drafts()).toHaveLength(0);
  expect(screen.queryByLabelText("Workflow name")).toBeNull();
});

it("leaves an unsaved AI editor out of Run history and reopens its exact draft", async () => {
  const f = fixture();
  press("New AI Workflow");
  const prompt = screen.getByLabelText("Task for the conductor");
  fireEvent.change(prompt, { target: { value: "Unpublished task" } });
  const [draft] = f.drafts();
  expect(draft.getSnapshot()).toMatchObject({
    dirty: true,
    document: { value: { prompt: "Unpublished task" } },
  });
  filter("run");
  await within(await screen.findByTestId("workflow-library-empty")).findByText("No runs yet");
  expect(screen.queryByLabelText("Task for the conductor")).toBeNull();
  expect(screen.queryByText(/^Unsaved document/)).toBeNull();
  expect(f.drafts()).toEqual([draft]);
  press("Drafts");
  press("Open draft");
  expect(screen.getByLabelText<HTMLSelectElement>("Library").value).toBe("definition");
  expect(screen.getByLabelText<HTMLTextAreaElement>("Task for the conductor").value).toBe(
    "Unpublished task",
  );
  expect(f.drafts()[0]).toBe(draft);
  expect(new Set(f.invoke.mock.calls.map(([method]) => method))).toEqual(
    new Set([workflowList.name, workflowWatch.name]),
  );
});

it("shows one run-specific empty state with no spurious pagination", async () => {
  const f = fixture();
  filter("run");
  const empty = await screen.findByTestId("workflow-library-empty");
  await within(empty).findByText("No runs yet");
  expect(screen.queryByTestId("workflow-library-detail")).toBeNull();
  expect(screen.queryByTestId("workflow-library-list")).toBeNull();
  expect(screen.queryByText("Previous results")).toBeNull();
  expect(screen.queryByText("More results")).toBeNull();
  expect(f.drafts()).toHaveLength(0);
});

function run(id: string): WorkflowEntry {
  return {
    ref: { scope, kind: "run", id, location: "repository", storeKey: "repo" },
    revision: "fixture",
    document: { kind: "run", value: { id, title: "Run " + id, status: "completed", phases: [] } },
  };
}

it("persists only the committed list width, retaining it through a constrained and hidden pane", async () => {
  const f = fixture([entry()]);
  await screen.findByText("Saved example");
  const pane = screen.getByTestId("workflows-sidebar").parentElement!;
  const key = "otto-workflows-sidebar-width";
  function current() {
    return handle.mock.calls.at(-1)![0];
  }
  function width() {
    return Math.round(current().sizes[0] * current().containerSize);
  }
  await measure(pane, 1001);
  expect(width()).toBe(280);
  act(() => current().onPreviewResizeSplit("workflows", [0.45, 0.55]));
  expect(width()).toBe(450);
  expect(await AsyncStorage.getItem(key)).toBeNull();
  await act(async () => current().onResizeSplit("workflows", [0.45, 0.55]));
  expect(await AsyncStorage.getItem(key)).toBe("450");
  await measure(pane, 701);
  expect(width()).toBeLessThan(450);
  await act(async () => current().onResizeSplit("workflows", current().sizes));
  expect(await AsyncStorage.getItem(key)).toBe("450");
  vi.mocked(useIsCompactFormFactor).mockReturnValue(true);
  f.show(scope.projectId);
  await measure(pane, 0);
  expect(await AsyncStorage.getItem(key)).toBe("450");
  vi.mocked(useIsCompactFormFactor).mockReturnValue(false);
  f.show(scope.projectId);
  await measure(pane, 1001);
  expect(width()).toBe(450);
  expect(await AsyncStorage.getItem(key)).toBe("450");
});

it("keeps the summary and paging controls outside the scrolling list", async () => {
  fixture(Array.from({ length: 51 }, (_, index) => run(String(index + 1))));
  filter("run");
  await screen.findByText("Saved 1");
  const header = screen.getByTestId("workflow-library-summary");
  expect(screen.getByTestId("workflow-library-items").contains(header)).toBe(false);
  expect(within(header).getByText("Runs")).toBeDefined();
  expect(within(header).getByText("1–50")).toBeDefined();
  expect(within(header).queryByRole("button", { name: "Previous results" })).toBeNull();
  press("More results");
  await screen.findByText("Saved 51");
  expect(within(header).queryByRole("button", { name: "More results" })).toBeNull();
  press("Previous results");
  await screen.findByText("Saved 1");
});

it("keeps a draft and its pinned actions when switching between split and compact panes", async () => {
  const f = fixture([entry()]);
  await screen.findByText("Saved example");
  expect(within(screen.getByTestId("workflow-library-summary")).getByText("1")).toBeDefined();
  press("Saved example");
  const input = await screen.findByLabelText<HTMLInputElement>("Workflow name");
  fireEvent.change(input, { target: { value: "Retained edit" } });
  const body = screen.getByTestId("workflow-editor-body");
  expect(body.contains(screen.getByTestId("workflow-editor-actions"))).toBe(false);
  vi.mocked(useIsCompactFormFactor).mockReturnValue(true);
  f.show(scope.projectId);
  expect(screen.queryByRole("button", { name: "Saved example" })).toBeNull();
  expect(screen.getByTestId("workflow-editor-body")).toBe(body);
  vi.mocked(useIsCompactFormFactor).mockReturnValue(false);
  f.show(scope.projectId);
  expect(screen.getByRole("button", { name: "Saved example" })).toBeDefined();
  expect(screen.getByTestId("workflow-editor-body")).toBe(body);
  expect(screen.getByLabelText<HTMLInputElement>("Workflow name").value).toBe("Retained edit");
  expect(f.drafts()).toHaveLength(1);
});

it("switches between saved definitions and runs without losing pending edits or leaking selections", async () => {
  const f = fixture([entry(), run("first"), run("second")]);
  await screen.findByText("Saved example");
  press("Saved example");
  fireEvent.change(await screen.findByLabelText("Workflow name"), {
    target: { value: "My local title" },
  });
  filter("run");
  await screen.findByText("Saved first");
  expect(screen.getByTestId("workflow-library-detail").textContent).toContain("Select a run");
  press("Saved first");
  await screen.findByText("Run first · completed");
  filter("run");
  expect(screen.getByTestId("workflow-library-detail").textContent).toContain(
    "Run first · completed",
  );
  press("Saved second");
  await screen.findByText("Run second · completed");
  expect(screen.queryByText("Run first · completed")).toBeNull();
  filter("definition");
  expect(screen.queryByText("Run second · completed")).toBeNull();
  await screen.findByText("Saved example");
  press("Saved example");
  expect((await screen.findByLabelText<HTMLInputElement>("Workflow name")).value).toBe(
    "My local title",
  );
  expect(f.drafts()).toHaveLength(1);
  expect(f.drafts()[0].getSnapshot()).toMatchObject({
    dirty: true,
    origin: { revision: "origin" },
  });
});

it("shows the compact run list instead of a draft and aligns new and retained templates with their filter", async () => {
  vi.mocked(useIsCompactFormFactor).mockReturnValue(true);
  const f = fixture();
  press("New Graph");
  fireEvent.change(screen.getByLabelText("Graph name"), { target: { value: "My local graph" } });
  filter("run");
  await screen.findByText("No runs yet");
  expect(screen.queryByLabelText("Graph name")).toBeNull();
  expect(screen.queryByText("Workflows library")).toBeNull();
  press("New template");
  expect(screen.getByLabelText<HTMLSelectElement>("Library").value).toBe("template");
  fireEvent.change(screen.getByLabelText("Prompt template"), {
    target: { value: "Local template" },
  });
  filter("run");
  press("Drafts");
  fireEvent.click(screen.getAllByRole("button", { name: "Open draft" })[1]);
  expect(screen.getByLabelText<HTMLSelectElement>("Library").value).toBe("template");
  expect(screen.getByLabelText<HTMLTextAreaElement>("Prompt template").value).toBe(
    "Local template",
  );
  expect(f.drafts()).toHaveLength(2);
  press("Drafts");
  fireEvent.click(screen.getAllByRole("button", { name: "Open draft" })[0]);
  expect(screen.getByLabelText<HTMLSelectElement>("Library").value).toBe("definition");
  expect(screen.getByLabelText<HTMLInputElement>("Graph name").value).toBe("My local graph");
});

it("limits draft actions to local ones and keeps templates out of Run", async () => {
  vi.mocked(useIsCompactFormFactor).mockReturnValue(true);
  fixture();
  press("New Graph");
  const actions = within(screen.getByTestId("workflow-editor-actions"));
  expect(actions.getByRole("button", { name: "Save" })).toBeDefined();
  expect(actions.getByRole("button", { name: "Validate" })).toBeDefined();
  expect(actions.getByRole("button", { name: "Run" }).getAttribute("aria-disabled")).toBe("true");
  press("More workflow actions");
  expect(actions.getByRole("menuitem", { name: "Copy" })).toBeDefined();
  expect(actions.queryByRole("menuitem", { name: "Delete" })).toBeNull();
  expect(actions.queryByRole("menuitem", { name: "Export" })).toBeNull();
  expect(actions.queryByRole("menuitem", { name: "Reload saved" })).toBeNull();
  press("New template");
  expect(screen.queryByRole("button", { name: "Run" })).toBeNull();
});

it("opens linked runs in Run history and leaves that filter when creating an AI draft", async () => {
  const linked = run("linked");
  fixture([linked], linked);
  await screen.findByText("Run linked · completed");
  expect(screen.getByLabelText<HTMLSelectElement>("Library").value).toBe("run");
  await screen.findByText("Saved linked");
  press("New AI Workflow");
  expect(screen.queryByText("Run linked · completed")).toBeNull();
  expect(screen.getByLabelText<HTMLSelectElement>("Library").value).toBe("definition");
  expect(screen.getByLabelText<HTMLInputElement>("Workflow name").value).toBe("New AI Workflow");
});

it("clears the definition launch form when browsing runs without requesting a start", async () => {
  const f = fixture([entry()]);
  await screen.findByText("Saved example");
  press("Saved example");
  await screen.findByLabelText("Workflow name");
  press("Run");
  expect(screen.getByTestId("workflow-library-detail").textContent).toContain("Run AI Workflow");
  filter("run");
  await screen.findByText("No runs yet");
  expect(screen.queryByText("Run AI Workflow")).toBeNull();
  expect(new Set(f.invoke.mock.calls.map(([method]) => method))).toEqual(
    new Set([workflowList.name, workflowWatch.name, workflowRead.name]),
  );
});
