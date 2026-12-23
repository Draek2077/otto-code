/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  controlSchedule,
  listSchedules,
  readSchedule,
  readScheduleHistory,
  ScheduleDocument,
  watchSchedules,
} from "@getpaseo/plugin/otto/schedules";
import { deferred } from "../workflows/test-fixtures";
import { OttoSchedulesEntry } from "./screen";
import { useIsCompactFormFactor } from "@/constants/layout";

const { invokePluginRpc, confirmDialog, hosts, availability } = vi.hoisted(() => ({
  invokePluginRpc: vi.fn(),
  confirmDialog: vi.fn(),
  hosts: [{ serverId: "host", label: "Fixture" }],
  availability: new Map<string, boolean | null>([["host", true]]),
}));
vi.mock("@/runtime/host-runtime", () => ({
  useHosts: () => hosts,
  useHostRuntimeConnectionStatuses: () => new Map([["host", "online"]]),
  getHostRuntimeStore: () => ({ getClient: () => ({ invokePluginRpc }) }),
}));
vi.mock("@/runtime/host-features", () => ({
  useHostFeatureAvailabilityMap: () => availability,
  useHostFeatureMap: () => availability,
}));
vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({
    projects: ["first", "second"].map((id) => ({
      viewKey: id,
      hosts: [
        { serverId: "host", serverName: "Fixture", projectId: id, projectName: id, workspaces: [] },
      ],
    })),
  }),
}));
vi.mock("@/hooks/use-aggregated-agents", () => ({ useAggregatedAgents: () => ({ agents: [] }) }));
vi.mock("@/utils/confirm-dialog", () => ({ confirmDialog }));
vi.mock("@/constants/layout", async (original) => ({
  ...(await original<typeof import("@/constants/layout")>()),
  useIsCompactFormFactor: vi.fn(),
}));
vi.mock("@/utils/copy-to-clipboard", () => ({}));
vi.mock("@/components/headers/menu-header", () => ({ MenuHeader: () => null }));
vi.mock("@/components/hosts/host-filter", () => ({}));
vi.mock("@/components/hosts/host-picker", () => ({ ALL_HOSTS_OPTION_ID: "all" }));
vi.mock("@/components/schedules/schedule-form-sheet", () => ({}));
vi.mock("@/components/ui/search-field", () => ({ SearchField: () => null }));
vi.mock("./fields", () => ({
  ScheduleChoice: function ScheduleChoice({
    label,
    value,
    options,
    change,
  }: {
    label: string;
    value: string;
    options: { value: string; label: string }[];
    change(value: string): void;
  }) {
    const onChange = React.useCallback(
      (event: React.ChangeEvent<HTMLSelectElement>) => change(event.target.value),
      [change],
    );
    return (
      <select aria-label={label} value={value} onChange={onChange}>
        {options.map((row) => (
          <option key={row.value} value={row.value}>
            {row.label}
          </option>
        ))}
      </select>
    );
  },
}));
vi.mock("./legacy-list", () => ({}));
vi.mock("./editor", () => ({}));
vi.mock("./storage", () => ({ ScheduleStorage: () => <span>Storage settings</span> }));
vi.mock("./transfer", () => ({}));
vi.mock("./result-link", () => ({}));
vi.mock("./evidence", () => ({ ScheduleEvidence: () => null }));

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.mocked(useIsCompactFormFactor).mockReturnValue(false);
  confirmDialog.mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function record(id: string, projectId = "first") {
  return ScheduleDocument.parse({
    ref: {
      scope: { hostId: "host", projectId },
      id,
      location: "repository",
      storeKey: "repo:" + projectId,
    },
    revision: "a".repeat(64),
    schedule: {
      id,
      name: projectId + "/" + id,
      prompt: "Prompt " + projectId + "/" + id,
      target: { type: "agent", agentId: "00000000-0000-4000-8000-000000000001" },
      cadence: { type: "every", everyMs: 60000 },
      status: "paused",
      createdAt: "now",
      updatedAt: "now",
      pausedAt: "now",
      nextRunAt: null,
      lastRunAt: null,
      maxRuns: null,
      expiresAt: null,
    },
  });
}
const missing =
  "This exact Schedule origin is unavailable or ambiguous. Refresh its storage diagnostics.";
function Legacy(): never {
  throw new Error("Expected the owned Schedules surface");
}
function NativeSchedules() {
  return <div>Native schedules</div>;
}

it("keeps a legacy host usable while another host is still connecting", () => {
  hosts.push({ serverId: "connecting", label: "Connecting" });
  availability.set("connecting", null);
  availability.set("host", false);
  try {
    render(<OttoSchedulesEntry Legacy={NativeSchedules} />);
    expect(screen.getByText("Native schedules")).toBeDefined();
    expect(invokePluginRpc).not.toHaveBeenCalled();
  } finally {
    hosts.pop();
    availability.delete("connecting");
    availability.set("host", true);
  }
});
function fixture(initial = [record("one")]) {
  let records = initial;
  const change = deferred<unknown>();
  const reply = deferred<unknown>();
  const control = vi.fn((_input: unknown) => reply.promise);
  const read = vi.fn((input: unknown) => {
    const ref = readSchedule.input.parse(input);
    const value = records.find((row) => row.ref.id === ref.id && row.ref.storeKey === ref.storeKey);
    return value
      ? { ok: true, value }
      : { ok: false, error: { code: "conflict", message: missing } };
  });
  invokePluginRpc.mockImplementation(async (_plugin: string, method: string, input: unknown) => {
    if (method === readSchedule.name) return read(input);
    if (method === readScheduleHistory.name)
      return { ok: true, value: { runs: [], total: 0, revision: "a".repeat(64) } };
    if (method === controlSchedule.name) return control(input);
    if (method === watchSchedules.name)
      return records === initial ? change.promise : new Promise(() => {});
    if (method !== listSchedules.name) throw new Error("Unexpected RPC " + method);
    const { scope } = listSchedules.input.parse(input);
    const items = records
      .filter((row) => !scope.projectId || row.ref.scope.projectId === scope.projectId)
      .map(({ ref, revision, schedule }) => ({
        name: schedule.name,
        target: schedule.target,
        cadence: schedule.cadence,
        status: schedule.status,
        nextRunAt: schedule.nextRunAt,
        lastRunAt: schedule.lastRunAt,
        maxRuns: schedule.maxRuns,
        expiresAt: schedule.expiresAt,
        ref,
        revision,
        promptPreview: schedule.prompt,
        runCount: 0,
        lastRun: null,
        repairReason: null,
        transfer: null,
      }));
    return {
      ok: true,
      value: {
        items,
        total: items.length,
        diagnostics: [],
        diagnosticTotal: 0,
        version: records === initial ? 1 : 2,
      },
    };
  });
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <OttoSchedulesEntry Legacy={Legacy} />
    </QueryClientProvider>,
  );
  return {
    read,
    control,
    publish(rows: ScheduleDocument[]) {
      records = rows;
      change.resolve({ ok: true, value: { version: 2 } });
    },
    respond: (response: unknown) =>
      act(async () => {
        if (response instanceof Error) reply.reject(response);
        else reply.resolve(response);
      }),
  };
}
async function select(id: string, project = "first") {
  // The previous project can have both the same count and the same schedule ID.
  const open = await screen.findByRole("button", {
    name: "Open schedule " + project + "/" + id,
  });
  fireEvent.click(open);
  await screen.findByText("Prompt " + project + "/" + id);
}
async function remove() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  });
}

it("closes the deleted detail without rereading its missing origin when the list changes first", async () => {
  const f = fixture();
  await select("one");
  const reads = f.read.mock.calls.length;
  await remove();
  expect(f.control).toHaveBeenCalledWith({
    ref: record("one").ref,
    expectedRevision: "a".repeat(64),
    command: { type: "delete" },
  });
  f.publish([]);
  await screen.findByText("0 schedules");
  expect(screen.getByText("Prompt first/one").textContent).toBe("Prompt first/one");
  await f.respond({ ok: true, value: { deleted: true } });
  expect(screen.queryByText(missing)?.textContent).toBeUndefined();
  expect(screen.queryByText("Prompt first/one")).toBeNull();
  expect(screen.queryByText("Close selection")).toBeNull();
  expect(screen.queryByText("Select a schedule")).toBeNull();
  expect(screen.getByText("No schedules yet")).toBeTruthy();
  expect(f.read).toHaveBeenCalledTimes(reads);
  expect(f.control).toHaveBeenCalledTimes(1);
});

it("returns to the compact list on acknowledgement without waiting for the next version", async () => {
  vi.mocked(useIsCompactFormFactor).mockReturnValue(true);
  const f = fixture([record("one"), record("two")]);
  await select("one");
  await remove();
  await f.respond({ ok: true, value: { deleted: true } });
  expect(screen.queryByText("Close selection")).toBeNull();
  expect(screen.queryByText("Prompt first/one")).toBeNull();
  f.publish([record("two")]);
  await screen.findByText("1 schedule");
  expect(screen.queryByTestId("otto-schedule-one")).toBeNull();
  await select("two");
  expect(f.control).toHaveBeenCalledTimes(1);
});

it.each([
  ["lost", new Error("connection lost"), /owning host did not confirm/],
  ["malformed", { ok: true, value: {} }, /could not be validated/],
  ["negative", { ok: true, value: { deleted: false } }, /could not be validated/],
  [
    "rejected",
    { ok: false, error: { code: "conflict", message: "Revision changed" } },
    /Revision changed/,
  ],
] as const)(
  "keeps the selection and inspection warning on a %s delete reply even if the list empties",
  async (_kind, response, warning) => {
    const f = fixture();
    await select("one");
    await remove();
    f.publish([]);
    await screen.findByText("0 schedules");
    await f.respond(response);
    expect(screen.queryByText(warning)?.textContent).toMatch(warning);
    expect(screen.getByText("Prompt first/one").textContent).toBe("Prompt first/one");
    expect(screen.getByRole("button", { name: "Delete" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    expect(f.control).toHaveBeenCalledTimes(1);
  },
);

it("keeps the detail and sends nothing when the user cancels confirmation", async () => {
  const f = fixture();
  await select("one");
  confirmDialog.mockResolvedValueOnce(false);
  await remove();
  expect(confirmDialog).toHaveBeenCalledTimes(1);
  expect(f.control).not.toHaveBeenCalled();
  expect(screen.getByText("Prompt first/one").textContent).toBe("Prompt first/one");
});

it("requires a delete command even when another control reply contains a deleted flag", async () => {
  const f = fixture();
  await select("one");
  fireEvent.click(screen.getByRole("button", { name: "Resume" }));
  await f.respond({ ok: true, value: { entry: record("one"), deleted: true } });
  expect(f.control).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Prompt first/one").textContent).toBe("Prompt first/one");
});

it("keeps a different detail selected while the first delete finishes", async () => {
  const f = fixture([record("one"), record("two")]);
  await select("one");
  await remove();
  await select("two");
  await f.respond({ ok: true, value: { deleted: true } });
  f.publish([record("two")]);
  await screen.findByText("1 schedule");
  expect(screen.getByText("Prompt first/two").textContent).toBe("Prompt first/two");
  expect(f.control).toHaveBeenCalledTimes(1);
});

it("keeps a non-detail selection opened during deletion", async () => {
  const f = fixture();
  await select("one");
  await remove();
  fireEvent.click(screen.getByRole("button", { name: "Storage" }));
  await screen.findByText("Storage settings");
  await f.respond({ ok: true, value: { deleted: true } });
  expect(screen.getByText("Storage settings").textContent).toBe("Storage settings");
  expect(f.control).toHaveBeenCalledTimes(1);
});

it("does not close a same-ID Schedule selected in a different project during deletion", async () => {
  const f = fixture([record("one"), record("one", "second")]);
  const project = screen.getByLabelText("Project");
  fireEvent.change(project, { target: { value: "project:host:first" } });
  await screen.findByText("1 schedule");
  await select("one");
  await remove();
  fireEvent.change(project, { target: { value: "project:host:second" } });
  await screen.findByText("1 schedule");
  await select("one", "second");
  await f.respond({ ok: true, value: { deleted: true } });
  expect(screen.getByText("Prompt second/one").textContent).toBe("Prompt second/one");
  expect(f.control).toHaveBeenCalledTimes(1);
});
