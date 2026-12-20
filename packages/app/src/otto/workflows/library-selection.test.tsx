/** @vitest-environment jsdom */
import React from "react";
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
vi.mock("../ui/feature-browser", () => ({ FeatureScopeSelect: () => null }));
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

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.mocked(useIsCompactFormFactor).mockReturnValue(false);
  vi.mocked(confirmDialog).mockReset().mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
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
    const { kind, scope: requested } = workflowList.input.parse(input);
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
    return { ok: true, value: { items, diagnostics: [], version: 1, nextOffset: null } };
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
  expect(screen.getByTestId("workflow-library-detail").textContent).toContain(
    "Select a saved Workflow",
  );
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
  await within(screen.getByTestId("workflow-library-list")).findByText(/^No /);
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

it("shows run-specific empty states in both wide panes without a selection", async () => {
  const f = fixture();
  filter("run");
  const list = screen.getByTestId("workflow-library-list");
  await within(list).findByText(/^No /);
  const detail = screen.getByTestId("workflow-library-detail");
  expect({ list: list.textContent, detail: detail.textContent }).toEqual({
    list: expect.stringContaining("No Workflow runs in this scope."),
    detail: "Runs appear here when a Workflow starts.",
  });
  expect(f.drafts()).toHaveLength(0);
});

function run(id: string): WorkflowEntry {
  return {
    ref: { scope, kind: "run", id, location: "repository", storeKey: "repo" },
    revision: "fixture",
    document: { kind: "run", value: { id, title: "Run " + id, status: "completed", phases: [] } },
  };
}

it("switches between saved definitions and runs without losing pending edits or leaking selections", async () => {
  const f = fixture([entry(), run("first"), run("second")]);
  await screen.findByText("Saved example");
  press("Saved example");
  fireEvent.change(await screen.findByLabelText("Workflow name"), {
    target: { value: "My local title" },
  });
  filter("run");
  await screen.findByText("Saved first");
  expect(screen.getByTestId("workflow-library-detail").textContent).toBe(
    "Select a run to inspect its status and results.",
  );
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
  await screen.findByText("No Workflow runs in this scope.");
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
  await screen.findByText("No Workflow runs in this scope.");
  expect(screen.queryByText("Run AI Workflow")).toBeNull();
  expect(new Set(f.invoke.mock.calls.map(([method]) => method))).toEqual(
    new Set([workflowList.name, workflowWatch.name, workflowRead.name]),
  );
});
