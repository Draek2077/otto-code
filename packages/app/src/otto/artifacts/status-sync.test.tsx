/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestPluginTab, subscribeToTestPlugin } from "@/otto/plugin-test-fixture";
import { PluginRpcProvider } from "@getpaseo/plugin/client/host";
import {
  aggregateArtifacts,
  filterArtifacts,
  listArtifacts,
  readArtifact,
  type ArtifactDocument,
  type ArtifactRef,
  type ArtifactSummary,
} from "@getpaseo/plugin/otto/artifacts";
import { lightTheme } from "@/styles/theme";
import type { HostFeatureSessionState } from "@/runtime/host-features";
import { ArtifactsScreen, ArtifactsWorkspace } from "./screen";

const { usePaseo, hostInfo } = vi.hoisted(() => ({ usePaseo: vi.fn(), hostInfo: vi.fn() }));
vi.mock("@getpaseo/plugin/client", async (original) => ({
  ...(await original<typeof import("@getpaseo/plugin/client")>()),
  usePaseo,
}));
vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../knowledge/review-model-picker", () => ({ ReviewModelPicker: () => null }));
vi.mock("@/hooks/use-providers-snapshot", () => ({ useProvidersSnapshot: () => ({}) }));
vi.mock("@/components/ui/combobox", () => ({}));
vi.mock("./source", () => ({ ArtifactSourceDisclosure: () => null }));
vi.mock("./settings", () => ({}));
vi.mock("@/utils/copy-to-clipboard", () => ({}));
vi.mock("../ui/feature-browser", async (original) => ({
  ...(await original<typeof import("../ui/feature-browser")>()),
  FeatureScopeSelect: ({
    value,
    options,
    onChange,
  }: React.ComponentProps<typeof import("../ui/feature-browser").FeatureScopeSelect>) => {
    const change = React.useCallback(
      (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value),
      [onChange],
    );
    return (
      <select aria-label="Project" value={value} onChange={change}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  },
}));
vi.mock("@/stores/session-store", () => ({
  useSessionStore: Object.assign(
    (select: (state: HostFeatureSessionState) => unknown) =>
      select({
        sessions: { host: { serverInfo: hostInfo() }, other: { serverInfo: hostInfo(false) } },
      }),
    // Draft attachment GC reads live sessions. These capability fixtures have no chat streams.
    { getState: () => ({ sessions: {} }) },
  ),
}));

beforeEach(() => {
  vi.stubGlobal("React", React);
  hostInfo.mockImplementation((updated = true) => ({
    features: {
      ottoArtifacts: true,
      ottoArtifactCreationEffort: true,
      ...(updated ? { ottoArtifactStatusFilter: true } : {}),
    },
  }));
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  usePaseo.mockReturnValue({
    projects: {
      list: async () => ({
        projects: [
          { projectId: "first", projectDisplayName: "Project one" },
          { projectId: "second", projectDisplayName: "Project two" },
        ],
      }),
    },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function report(status: "generating" | "ready", projectId = "first"): ArtifactDocument {
  const ready = status === "ready";
  return {
    artifact: {
      id: "report",
      name: projectId,
      description: "Test report",
      projectId,
      status,
      revision: ready ? "b".repeat(64) : "a".repeat(64),
      location: "repository",
      starred: false,
      createdAt: "start",
      updatedAt: ready ? "end" : "start",
      error: null,
      repairAvailable: false,
      previewAvailable: ready,
      hasData: false,
      source: null,
      provider: null,
      model: null,
    },
    runs: [
      {
        id: "run",
        trigger: "create",
        status: ready ? "succeeded" : "running",
        startedAt: "start",
        endedAt: ready ? "end" : null,
        error: null,
        provider: null,
        model: null,
      },
    ],
    lock: null,
    html: ready
      ? `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"></head><body><p>OK</p></body></html>`
      : null,
    data: null,
    path: "/fixture/report.html",
    transcript: "",
  };
}

const host = { id: "host", label: "Test host" };
const otherHost = { id: "other", label: "Other host" };
const layout = { compact: false, platform: "web" } as const;
const params = {};
function fixture(aggregate = false, listItems?: () => Promise<ArtifactSummary[]>) {
  const panel = createTestPluginTab();
  const cache = new QueryClient();
  const read = vi.fn(async (reference: ArtifactRef) =>
    report("generating", reference.scope.target.id),
  );
  const list = vi.fn(async () => {
    if (listItems) return listItems();
    const first = report("generating").artifact;
    return aggregate
      ? [first, report("generating", "second").artifact, { ...first, location: "host" as const }]
      : [first];
  });
  const invoke = vi.fn(async (method: string, input: unknown) => {
    if (method === readArtifact.name) {
      const reference = readArtifact.input.parse(input);
      return { ok: true, value: await read(reference) };
    }
    const contract = [listArtifacts, aggregateArtifacts, filterArtifacts].find(
      (rpc) => rpc.name === method,
    );
    if (!contract) throw new Error("Unexpected RPC: " + method);
    const request = contract.input.parse(input);
    const { query = "", offset = 0 } = request;
    const target = "scope" in request ? request.scope.target : null;
    const items = (await list()).filter(
      (item) =>
        (target?.kind !== "project" || target.id === item.projectId) &&
        (!("status" in request) || item.status === request.status) &&
        `${item.name} ${item.description}`.toLowerCase().includes(query.toLowerCase()),
    );
    return {
      ok: true,
      value: {
        items: items.slice(offset, offset + 100),
        total: items.length,
        projectId: "first",
        diagnostics: [],
        selectedLocation: "repository",
        settingsRevision: "0".repeat(64),
      },
    };
  });
  const surface = (workspaceId: string, owner = host) => (
    <QueryClientProvider client={cache}>
      <PluginRpcProvider invoke={invoke} subscribe={subscribeToTestPlugin}>
        {aggregate ? (
          <ArtifactsScreen
            openScreen={vi.fn()}
            host={owner}
            layout={layout}
            theme={lightTheme}
            active
            params={params}
          />
        ) : (
          <ArtifactsWorkspace
            host={owner}
            layout={layout}
            theme={lightTheme}
            context="workspace"
            {...panel}
            workspaceId={workspaceId}
          />
        )}
      </PluginRpcProvider>
    </QueryClientProvider>
  );
  const view = render(surface("one"));
  return {
    read,
    list,
    invoke,
    rerender: () => view.rerender(surface("one")),
    changeWorkspace: () => view.rerender(surface("two")),
    changeHost: () => view.rerender(surface("one", otherHost)),
  };
}

async function selectReport() {
  const card = await screen.findByTestId("artifact-card-report");
  fireEvent.click(within(card).getByRole("button", { name: /^Open artifact / }));
  const detail = await screen.findByTestId("artifact-detail");
  expect(card.textContent).toContain("generating");
  expect(detail.textContent).toContain("create · running");
  return { card, detail };
}

const previewPending = "Generating artifact. No preview yet.";
const previewUnavailable = "No safe preview is available.";

it("distinguishes a loading read from a pending preview and then shows the completed output", async () => {
  const { read } = fixture();
  const first = Promise.withResolvers<ArtifactDocument>();
  read.mockReturnValueOnce(first.promise);
  fireEvent.click(await screen.findByRole("button", { name: /^Open artifact / }));
  await screen.findByText("Loading artifact...");
  expect(screen.queryByText(previewPending)).toBeNull();
  expect(screen.queryByText(previewUnavailable)).toBeNull();
  expect(screen.queryByTitle("Artifact preview")).toBeNull();

  first.resolve(report("generating"));
  const detail = await screen.findByTestId("artifact-detail");
  expect(detail.textContent).not.toContain(previewUnavailable);
  expect(within(detail).getByText(previewPending)).toBeTruthy();
  expect(within(detail).queryByTitle("Artifact preview")).toBeNull();

  read.mockResolvedValue(report("ready"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  const frame = await within(detail).findByTitle("Artifact preview");
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(frame.getAttribute("srcdoc")).toContain("OK");
  expect(within(detail).queryByText(previewPending)).toBeNull();
  expect(within(detail).queryByText(previewUnavailable)).toBeNull();
});

it("does not infer preview state from a generating card when the document read fails", async () => {
  const { read } = fixture();
  read.mockRejectedValueOnce(new Error("Artifact read failed"));
  fireEvent.click(await screen.findByRole("button", { name: /^Open artifact / }));
  await screen.findByText("Artifact read failed");
  expect(screen.queryByText(previewPending)).toBeNull();
  expect(screen.queryByText(previewUnavailable)).toBeNull();
  expect(screen.queryByTitle("Artifact preview")).toBeNull();
});

it.each(["generating", "ready"] as const)(
  "removes an earlier preview when the host rejects missing or invalid output while %s",
  async (status) => {
    const valid = report("ready");
    const { read } = fixture(false, async () => [valid.artifact]);
    read.mockResolvedValue(valid);
    fireEvent.click(await screen.findByRole("button", { name: /^Open artifact / }));
    await screen.findByTitle("Artifact preview");

    // The host withholds the rejected bytes and reports a warning even during generation.
    const rejected = report(status);
    rejected.artifact.revision = "c".repeat(64);
    rejected.artifact.previewAvailable = false;
    rejected.artifact.repairAvailable = true;
    rejected.artifact.error = "Artifact HTML is missing or invalid.";
    rejected.html = null;
    read.mockResolvedValue(rejected);
    const detail = within(screen.getByTestId("artifact-detail"));
    fireEvent.click(detail.getByRole("button", { name: "Reload saved output" }));
    await detail.findByText(previewUnavailable);
    expect(detail.getByText("Artifact HTML is missing or invalid.")).toBeTruthy();
    expect(detail.queryByText(previewPending)).toBeNull();
    expect(detail.queryByTitle("Artifact preview")).toBeNull();
  },
);

it.each(["create", "regenerate"] as const)(
  "preserves the available output and the failure warning when %s fails",
  async (trigger) => {
    const running = report("generating");
    running.runs[0].trigger = trigger;
    if (trigger === "regenerate") {
      running.artifact.previewAvailable = true;
      running.html = report("ready").html;
    }
    const { read } = fixture(false, async () => [running.artifact]);
    read.mockResolvedValue(running);
    fireEvent.click(await screen.findByRole("button", { name: /^Open artifact / }));
    const detail = within(await screen.findByTestId("artifact-detail"));
    if (trigger === "regenerate") {
      expect(detail.getByTitle("Artifact preview").getAttribute("srcdoc")).toContain("OK");
      expect(detail.queryByText(previewPending)).toBeNull();
    } else {
      expect(detail.getByText(previewPending)).toBeTruthy();
      expect(detail.queryByTitle("Artifact preview")).toBeNull();
    }

    const error = "Artifact generation failed.";
    read.mockResolvedValue({
      ...running,
      artifact: { ...running.artifact, revision: "d".repeat(64), status: "error", error },
      runs: [{ ...running.runs[0], status: "failed", error, endedAt: "end" }],
    });
    fireEvent.click(detail.getByRole("button", { name: "Reload saved output" }));
    await detail.findByText(error);
    expect(detail.queryByText(previewPending)).toBeNull();
    if (trigger === "regenerate") {
      expect(detail.getByTitle("Artifact preview").getAttribute("srcdoc")).toContain("OK");
      expect(detail.queryByText(previewUnavailable)).toBeNull();
    } else {
      expect(detail.queryByTitle("Artifact preview")).toBeNull();
      expect(detail.getByText(previewUnavailable)).toBeTruthy();
    }
  },
);

it("Refresh artifacts reads the selected run and preview when the list finishes first", async () => {
  const { list, read } = fixture();
  const { card, detail } = await selectReport();
  const name = within(detail).getByRole<HTMLInputElement>("textbox", { name: "Artifact name" });
  fireEvent.change(name, { target: { value: "Unsaved name" } });
  const pending = Promise.withResolvers<ArtifactDocument>();
  list.mockResolvedValue([report("ready").artifact]);
  read.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole("button", { name: "Refresh artifacts" }));
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(list).toHaveBeenCalledTimes(2);
  expect(card.textContent).toContain("generating");
  expect(detail.textContent).toContain("create · running");
  pending.resolve(report("ready"));
  await waitFor(() => expect(card.textContent).toContain("ready"));
  await waitFor(() => expect(detail.textContent).toContain("create · succeeded"));
  expect(within(detail).getByTitle("Artifact preview").getAttribute("srcdoc")).toContain("OK");
  expect(name.value).toBe("Unsaved name");
  expect(detail.textContent).toContain("Your draft is retained");
  expect(read).toHaveBeenCalledTimes(2);
});

it("a detail poll updates the card before the next library poll", async () => {
  const { read, list } = fixture();
  const { card, detail } = await selectReport();
  read.mockResolvedValue(report("ready"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  await waitFor(() => expect(detail.textContent).toContain("create · succeeded"));
  await waitFor(() => expect(card.textContent).toContain("ready"));
  expect(list).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Close selection" }));
  expect(screen.queryByTestId("artifact-detail")).toBeNull();
  expect(card.textContent).toContain("ready");
});

it("a changed library revision refreshes the run before the next detail poll", async () => {
  const { list, read } = fixture();
  await screen.findByTestId("artifact-card-report");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000);
  });
  const { card, detail } = await selectReport();
  list.mockResolvedValue([report("ready").artifact]);
  read.mockResolvedValue(report("ready"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4000);
  });
  await waitFor(() => expect(detail.textContent).toContain("create · succeeded"));
  await waitFor(() => expect(card.textContent).toContain("ready"));
  expect(read).toHaveBeenCalledTimes(2);
});

it("reopening a refreshed card cannot publish an older cached document while reading", async () => {
  const { list, read } = fixture();
  const { card } = await selectReport();
  fireEvent.click(screen.getByRole("button", { name: "Close selection" }));
  list.mockResolvedValue([report("ready").artifact]);
  fireEvent.click(screen.getByRole("button", { name: "Refresh artifacts" }));
  await waitFor(() => expect(card.textContent).toContain("ready"));

  const pending = Promise.withResolvers<ArtifactDocument>();
  read.mockReturnValueOnce(pending.promise);
  fireEvent.click(within(card).getByRole("button", { name: /^Open artifact / }));
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  expect(card.textContent).toContain("ready");
  expect(screen.queryByText(/create · running/)).toBeNull();
  pending.resolve(report("ready"));
  await screen.findByText(/create · succeeded/);
  expect(card.textContent).toContain("ready");
});

it("only updates the exact project, location and id in the all-projects list", async () => {
  const { read } = fixture(true);
  const [card, otherProject, otherStore] = await screen.findAllByTestId("artifact-card-report");
  fireEvent.click(within(card).getByRole("button", { name: /^Open artifact / }));
  const detail = await screen.findByTestId("artifact-detail");
  read.mockResolvedValue(report("ready"));
  fireEvent.click(within(detail).getByRole("button", { name: "Reload saved output" }));
  await waitFor(() => expect(card.textContent).toContain("ready"));
  expect(otherProject.textContent).toContain("generating · repository");
  expect(otherStore.textContent).toContain("generating · host");
});

it.each(["changeWorkspace", "changeHost"] as const)(
  "drops the selection on %s even when the new artifact has the same id",
  async (change) => {
    const f = fixture();
    await selectReport();
    const old = Promise.withResolvers<ArtifactDocument>();
    f.read.mockReturnValueOnce(old.promise);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(f.read).toHaveBeenCalledTimes(2);
    f.list.mockResolvedValue([report("generating", "second").artifact]);
    f[change]();
    await screen.findByText("second");
    await act(async () => {
      old.resolve(report("ready"));
    });
    expect(screen.queryByTestId("artifact-detail")).toBeNull();
    expect(screen.getByTestId("artifact-card-report").textContent).toContain("generating");
  },
);

const resultRange = /\d+–\d+ of \d+/;

it("shows the empty library without a fictitious result range", async () => {
  fixture(true, async () => []);
  await screen.findByText("No artifacts yet");
  expect(screen.queryByText("Select an artifact")).toBeNull();
  expect(screen.queryByText(resultRange)).toBeNull();
  expect(screen.queryByRole("button", { name: "Previous results" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Next results" })).toBeNull();
});

it("waits for rows before showing a range, including after a failed read", async () => {
  const pending = Promise.withResolvers<ArtifactSummary[]>();
  const { list } = fixture(false, () => pending.promise);
  await screen.findByText("Loading Artifacts...");
  expect(screen.queryByText(resultRange)).toBeNull();
  pending.reject(new Error("Artifact library unavailable"));
  await screen.findByText("Artifact library unavailable");
  expect(screen.queryByText(resultRange)).toBeNull();
  expect(screen.queryByText("No artifacts yet")).toBeNull();

  list.mockResolvedValue([report("ready").artifact]);
  fireEvent.click(screen.getByRole("button", { name: "Refresh artifacts" }));
  await screen.findByText("1–1 of 1");
  expect(screen.queryByText("Artifact library unavailable")).toBeNull();
});

it("distinguishes an empty search from an empty library and restores the range on clear", async () => {
  fixture(true);
  await screen.findByText("1–3 of 3");
  fireEvent.change(screen.getByLabelText("Search artifacts"), { target: { value: "no-match" } });
  await screen.findByText("No matching artifacts");
  expect(screen.queryAllByTestId("artifact-card-report")).toHaveLength(0);
  expect(screen.queryByText(resultRange)).toBeNull();
  expect(screen.queryByText("No artifacts yet")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  await screen.findByText("1–3 of 3");
  expect(screen.getAllByTestId("artifact-card-report")).toHaveLength(3);
});

function reports(count: number, status: "ready" | "generating" = "ready") {
  const item = report(status).artifact;
  return Array.from({ length: count }, (_, index) => ({
    ...item,
    id: `report-${index + 1}`,
    name: `Report ${index + 1}`,
  }));
}

function pageControl(name: "Next results" | "Previous results") {
  return within(screen.getByTestId("artifact-pages")).getByRole("button", { name });
}

it("pages through full and partial results and starts a new search on the first page", async () => {
  fixture(true, async () => reports(205));
  await screen.findByText("1–100 of 205");
  expect(screen.getAllByTestId(/^artifact-card-/)).toHaveLength(100);
  expect(pageControl("Previous results").getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(pageControl("Next results"));
  await screen.findByText("101–200 of 205");
  expect(screen.getByTestId("artifact-card-report-101")).toBeTruthy();
  fireEvent.click(pageControl("Next results"));
  await screen.findByText("201–205 of 205");
  expect(screen.getAllByTestId(/^artifact-card-/)).toHaveLength(5);
  expect(pageControl("Next results").getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(pageControl("Previous results"));
  await screen.findByText("101–200 of 205");
  fireEvent.change(screen.getByLabelText("Search artifacts"), { target: { value: "Report 205" } });
  await screen.findByText("1–1 of 1");
  expect(screen.getByTestId("artifact-card-report-205")).toBeTruthy();
});

it.each([2, 0])(
  "keeps a way back when a refresh leaves only %i artifacts on earlier pages",
  async (remaining) => {
    const { list } = fixture(false, async () => reports(101));
    await screen.findByText("1–100 of 101");
    fireEvent.click(pageControl("Next results"));
    await screen.findByText("101–101 of 101");

    list.mockResolvedValue(reports(remaining));
    fireEvent.click(screen.getByRole("button", { name: "Refresh artifacts" }));
    await screen.findByText(remaining ? "No artifacts on this page" : "No artifacts yet");
    expect(screen.queryByText(resultRange)).toBeNull();
    expect(pageControl("Next results").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(pageControl("Previous results"));
    await screen.findByText(remaining ? "1–2 of 2" : "No artifacts yet");
    expect(screen.queryAllByTestId(/^artifact-card-/)).toHaveLength(remaining);
    expect(screen.queryByText(resultRange)?.textContent).toBe(remaining ? "1–2 of 2" : undefined);
  },
);

it("keeps Previous available while a later page loads and after its read fails", async () => {
  const { list } = fixture(false, async () => reports(101));
  await screen.findByText("1–100 of 101");
  const pending = Promise.withResolvers<ArtifactSummary[]>();
  list.mockReturnValueOnce(pending.promise);
  fireEvent.click(pageControl("Next results"));
  await screen.findByText("Loading Artifacts...");
  expect(screen.queryByText(resultRange)).toBeNull();
  expect(pageControl("Previous results")).toBeTruthy();

  pending.reject(new Error("Second page unavailable"));
  await screen.findByText("Second page unavailable");
  expect(screen.queryByText(resultRange)).toBeNull();
  expect(screen.queryByText("No artifacts yet")).toBeNull();
  fireEvent.click(pageControl("Previous results"));
  await screen.findByText("1–100 of 101");
  expect(screen.queryByText("Second page unavailable")).toBeNull();
});

it("finds a failed artifact beyond the first page with the release status filters", async () => {
  const failed = { ...report("ready", "second").artifact, status: "error" as const };
  fixture(true, async () => [...reports(100), failed]);
  await screen.findByText("1–100 of 101");
  expect(screen.queryByTestId("artifact-card-report")).toBeNull();
  expect(screen.queryByTestId("artifacts-filter-error")?.textContent).toBe("Failed");
  fireEvent.click(screen.getByText("Failed"));
  await screen.findByText("1–1 of 1");
  expect(screen.getByTestId("artifact-card-report").textContent).toContain("second");
  fireEvent.click(screen.getByText("In progress"));
  await screen.findByText("No in progress artifacts");
  expect(screen.queryByText(resultRange)).toBeNull();
  fireEvent.click(screen.getByText("Generated"));
  await screen.findByText("1–100 of 100");
  fireEvent.click(screen.getByText("All"));
  await screen.findByText("1–100 of 101");
});

it("combines status and search across projects, resetting pages and ignoring a late old scope", async () => {
  const second = report("ready", "second").artifact;
  const { list, invoke } = fixture(true, async () => [
    ...reports(101),
    second,
    report("generating").artifact,
  ]);
  await screen.findByText("1–100 of 103");
  fireEvent.click(pageControl("Next results"));
  await screen.findByText("101–103 of 103");
  fireEvent.click(screen.getByText("Generated"));
  await screen.findByText("1–100 of 102");
  fireEvent.click(pageControl("Next results"));
  await screen.findByText("101–102 of 102");
  fireEvent.change(screen.getByLabelText("Search artifacts"), { target: { value: "sECOND" } });
  await screen.findByText("1–1 of 1");
  const old = Promise.withResolvers<ArtifactSummary[]>();
  list.mockReturnValueOnce(old.promise);
  fireEvent.change(screen.getByLabelText("Project"), { target: { value: "second" } });
  await screen.findByText("Loading Artifacts...");
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith(filterArtifacts.name, {
      scope: { hostId: "host", target: { kind: "project", id: "second" } },
      query: "sECOND",
      status: "ready",
      offset: 0,
    }),
  );
  fireEvent.change(screen.getByLabelText("Project"), { target: { value: "first" } });
  await screen.findByText("No matching artifacts");
  await act(async () => {
    old.resolve([second]);
  });
  expect(screen.queryByText(resultRange)).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("Search artifacts").value).toBe("sECOND");
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  await screen.findByText("1–100 of 101");
  fireEvent.click(pageControl("Next results"));
  await screen.findByText("101–101 of 101");
  fireEvent.change(screen.getByLabelText("Project"), { target: { value: "second" } });
  await screen.findByText("1–1 of 1");
  expect(screen.getByTestId("artifacts-filter-ready").getAttribute("aria-selected")).toBe("true");
});

it("keeps status while recovering a failed read, ignores a late filter and refreshes the same workspace", async () => {
  const { list, invoke } = fixture();
  await screen.findByText("1–1 of 1");
  const pending = Promise.withResolvers<ArtifactSummary[]>();
  list.mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByText("Generated"));
  await screen.findByText("Loading Artifacts...");
  expect(screen.queryByText(resultRange)).toBeNull();
  list.mockRejectedValueOnce(new Error("Filtered read failed"));
  fireEvent.click(screen.getByText("Failed"));
  await screen.findByText("Filtered read failed");
  await act(async () => {
    pending.resolve([report("ready").artifact]);
  });
  expect(screen.getByText("Filtered read failed")).toBeTruthy();
  expect(screen.queryByText(resultRange)).toBeNull();
  expect(screen.queryByText("No failed artifacts")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh artifacts" }));
  await screen.findByText("No failed artifacts");
  expect(screen.queryByRole("button", { name: "Previous results" })).toBeNull();
  expect(invoke).toHaveBeenLastCalledWith(filterArtifacts.name, {
    scope: { hostId: "host", target: { kind: "workspace", id: "one" } },
    query: "",
    status: "error",
    offset: 0,
  });
  list.mockResolvedValue([{ ...report("ready").artifact, status: "error" }]);
  fireEvent.click(screen.getByRole("button", { name: "Refresh artifacts" }));
  await screen.findByText("1–1 of 1");
  expect(screen.getByTestId("artifact-card-report").textContent).toContain("error");
});

it("recovers from a filtered page shrinking without returning cached counts or clearing status", async () => {
  const running = report("generating").artifact;
  const { list } = fixture(false, async () => [...reports(101), running]);
  await screen.findByText("1–100 of 102");
  fireEvent.click(screen.getByText("Generated"));
  await screen.findByText("1–100 of 101");
  fireEvent.click(pageControl("Next results"));
  await screen.findByText("101–101 of 101");
  list.mockResolvedValue([...reports(2), running]);
  fireEvent.click(screen.getByRole("button", { name: "Refresh artifacts" }));
  await screen.findByText("No artifacts on this page");
  expect(screen.queryByText(resultRange)).toBeNull();
  fireEvent.click(pageControl("Previous results"));
  await screen.findByText("1–2 of 2");
  expect(screen.queryByTestId("artifact-card-report")).toBeNull();
});

it.each(["In progress", "Generated"])(
  "reconciles a detail poll with %s and preserves the selected draft",
  async (label) => {
    const { list, read } = fixture();
    const { detail } = await selectReport();
    const name = within(detail).getByRole<HTMLInputElement>("textbox", { name: "Artifact name" });
    fireEvent.change(name, { target: { value: "Unsaved title" } });
    fireEvent.click(screen.getByText(label));
    await screen.findByText(label === "Generated" ? "No generated artifacts" : "1–1 of 1");
    list.mockResolvedValue([report("ready").artifact]);
    read.mockResolvedValue(report("ready"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    await waitFor(() => expect(detail.textContent).toContain("create · succeeded"));
    await screen.findByText(label === "Generated" ? "1–1 of 1" : "No in progress artifacts");
    if (label === "In progress") {
      expect(screen.queryByTestId("artifact-card-report")).toBeNull();
      expect(screen.queryByText(resultRange)).toBeNull();
      fireEvent.click(screen.getByText("Generated"));
    }
    expect((await screen.findByTestId("artifact-card-report")).textContent).toContain("ready");
    expect(name.value).toBe("Unsaved title");
    expect(screen.getByTestId("artifact-detail")).toBe(detail);
    fireEvent.click(screen.getByText("All"));
    await screen.findByText("1–1 of 1");
    fireEvent.click(screen.getByText("Close selection"));
    expect(screen.getByTestId("artifact-card-report").textContent).toContain("ready");
  },
);

it("keeps ordinary browsing and search on a host with only the earlier capabilities", async () => {
  const { changeHost, invoke } = fixture(true);
  await screen.findByText("1–3 of 3");
  fireEvent.click(screen.getByText("Failed"));
  await screen.findByText("No failed artifacts");
  invoke.mockClear();
  changeHost();
  await screen.findByText("1–3 of 3");
  expect(screen.queryByTestId("artifacts-status-filter")).toBeNull();
  expect(screen.getByText("Update the host to filter artifacts by status.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Search artifacts"), { target: { value: "second" } });
  await screen.findByText("1–1 of 1");
  expect(invoke.mock.calls.map(([method]) => method)).toEqual([
    aggregateArtifacts.name,
    aggregateArtifacts.name,
  ]);
});

it("drops a selected status if the same host no longer advertises filtering", async () => {
  const { invoke, rerender } = fixture(false, async () => [
    ...reports(101),
    report("generating").artifact,
  ]);
  await screen.findByText("1–100 of 102");
  fireEvent.click(screen.getByText("Generated"));
  await screen.findByText("1–100 of 101");
  fireEvent.click(pageControl("Next results"));
  await screen.findByText("101–101 of 101");
  invoke.mockClear();
  hostInfo.mockReturnValue({ features: { ottoArtifacts: true } });
  rerender();
  await screen.findByText("1–100 of 102");
  expect(screen.queryByTestId("artifacts-status-filter")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh artifacts" }));
  await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
  expect(invoke.mock.calls.every(([method]) => method === listArtifacts.name)).toBe(true);
});

it("does not let a late first filtered page undo a newer selected run", async () => {
  const { list, read } = fixture();
  const { detail } = await selectReport();
  const old = Promise.withResolvers<ArtifactSummary[]>();
  list.mockReturnValueOnce(old.promise);
  fireEvent.click(screen.getByText("In progress"));
  await screen.findByText("Loading Artifacts...");
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  list.mockResolvedValue([report("ready").artifact]);
  read.mockResolvedValue(report("ready"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  await waitFor(() => expect(detail.textContent).toContain("create · succeeded"));
  await act(async () => {
    old.resolve([report("generating").artifact]);
  });
  await screen.findByText("No in progress artifacts");
  expect(screen.queryByTestId("artifact-card-report")).toBeNull();
  expect(screen.queryByText(resultRange)).toBeNull();
});

it("refreshes the selected run and fills a vacated filtered slot from the next page", async () => {
  const running = report("generating").artifact;
  const others = reports(100, "generating");
  const { list, read } = fixture(false, async () => [running, ...others]);
  await screen.findByText("1–100 of 101");
  fireEvent.click(screen.getByText("In progress"));
  await screen.findByText("1–100 of 101");
  const { detail } = await selectReport();
  expect(screen.queryByTestId("artifact-card-report-100")).toBeNull();
  const document = Promise.withResolvers<ArtifactDocument>();
  read.mockReturnValueOnce(document.promise);
  list.mockResolvedValue([report("ready").artifact, ...others]);
  fireEvent.click(screen.getByRole("button", { name: "Refresh artifacts" }));
  await screen.findByText("1–100 of 100");
  expect(screen.queryByTestId("artifact-card-report")).toBeNull();
  expect(screen.getByTestId("artifact-card-report-100")).toBeTruthy();
  document.resolve(report("ready"));
  await waitFor(() => expect(detail.textContent).toContain("create · succeeded"));
  await screen.findByText("1–100 of 100");
  expect(screen.getAllByTestId(/^artifact-card-/)).toHaveLength(100);
  expect(within(detail).getByTitle("Artifact preview")).toBeTruthy();
  fireEvent.click(screen.getByText("Generated"));
  await screen.findByText("1–1 of 1");
  expect(screen.getByTestId("artifact-card-report").textContent).toContain("ready");
});
