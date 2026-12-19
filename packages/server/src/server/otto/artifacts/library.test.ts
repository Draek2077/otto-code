import { afterEach, expect, it, vi } from "vitest";
import {
  aggregateArtifacts,
  filterArtifacts,
  listArtifacts,
  type ArtifactSummary,
} from "@getpaseo/plugin/otto/artifacts";
import { ArtifactDaemonService } from "./service.js";
import * as files from "./files.js";
import * as storage from "./storage.js";

afterEach(() => vi.restoreAllMocks());

const hostId = "fixture";
const scope = { hostId, target: { kind: "project", id: "first" } };
function fixture() {
  // Use the actual metadata parser and service with in-memory discovery and reads.
  const bytes = new Map<string, string>();
  vi.spyOn(files, "safeDirectory").mockResolvedValue(undefined);
  vi.spyOn(files, "readBounded").mockImplementation(async (path) => bytes.get(path) ?? null);
  vi.spyOn(storage, "selectedStore").mockImplementation(async (stores) => stores[0]);
  vi.spyOn(storage, "listStore").mockImplementation(async (store) => {
    if (store.location !== "repository") return { items: [], diagnostics: [] };
    const projectId = store.project.projectId;
    async function entry(id: string, status: ArtifactSummary["status"], damaged = false) {
      const path = storage.paths(store, id).record;
      const record: storage.StoredArtifact = {
        id,
        name: id,
        description: "Quarterly review",
        projectId,
        status,
        starred: false,
        createdAt: "start",
        updatedAt: "end",
        generationHostId: "another-owner",
        generationProvider: null,
        generationModel: null,
        errorMessage: null,
      };
      if (damaged) bytes.set(path, "{broken");
      bytes.set(damaged ? path + ".last-good" : path, JSON.stringify(record));
      const result = await storage.readArtifactAt(store, id);
      if (!result) throw new Error("Missing fixture");
      return result;
    }
    const items =
      projectId === "first"
        ? [
            ...(await Promise.all(
              Array.from({ length: 101 }, (_, i) =>
                entry("a" + String(i).padStart(3, "0"), "ready"),
              ),
            )),
            await entry("failure", "error"),
            await entry("running", "generating"),
          ]
        : [await entry("damaged", "generating", true), await entry("z", "ready")];
    return { items, diagnostics: [projectId + " diagnostic"] };
  });
  const service = new ArtifactDaemonService({
    hostId,
    home: "/fixture",
    workspaces: {
      get: async (id) => (id === "workspace" ? { projectId: "second", archivedAt: null } : null),
    },
    metadata: {
      read: async (projectId) => ({
        projectId,
        rootPath: "/fixture/" + projectId,
        record: {},
        revision: "a".repeat(64),
      }),
      update: vi.fn(),
    },
    projects: async () => [
      { projectId: "first", archivedAt: null },
      { projectId: "second", archivedAt: null },
      { projectId: "archived", archivedAt: "yesterday" },
    ],
    generation: vi.fn(),
  });
  return async (input: unknown, method = filterArtifacts.name) =>
    filterArtifacts.output.parse(await service.invoke(method, input));
}

it("counts and pages the filtered project or aggregate after search, keeping the ordinary routes intact", async () => {
  const read = fixture();
  const all = await read({ hostId }, aggregateArtifacts.name);
  expect(all).toMatchObject({ ok: true, value: { total: 105 } });
  if (!all.ok) throw new Error(all.error.message);
  expect(all.value.items).toHaveLength(100);
  expect(all.value.items.every((item) => item.status === "ready")).toBe(true);
  expect(await read({ scope }, listArtifacts.name)).toMatchObject({
    ok: true,
    value: { total: 103 },
  });
  expect(await read({ scope, status: "error", query: "QUARTER" })).toMatchObject({
    ok: true,
    value: { total: 1, items: [{ id: "failure" }] },
  });
  expect(await read({ hostId, status: "ready", offset: 100 })).toMatchObject({
    ok: true,
    value: { total: 102, items: [{ id: "a100" }, { id: "z" }] },
  });
  expect(await read({ scope, status: "ready", offset: 100 })).toMatchObject({
    ok: true,
    value: { total: 101, items: [{ id: "a100" }] },
  });
  expect(await read({ hostId, status: "generating", query: "failure" })).toMatchObject({
    ok: true,
    value: { total: 0, items: [] },
  });
});

it("matches the displayed recovery status, resolves workspace ownership and preserves diagnostics", async () => {
  const read = fixture();
  expect(await read({ hostId, status: "error" })).toMatchObject({
    ok: true,
    value: {
      total: 2,
      items: [
        { id: "damaged", status: "error" },
        { id: "failure", status: "error" },
      ],
      diagnostics: ["first diagnostic", "second diagnostic"],
    },
  });
  expect(await read({ hostId, status: "generating" })).toMatchObject({
    ok: true,
    value: { total: 1, items: [{ id: "running" }] },
  });
  const workspace = { hostId, target: { kind: "workspace", id: "workspace" } };
  expect(await read({ scope: workspace, status: "error" })).toMatchObject({
    ok: true,
    value: { projectId: "second", total: 1, items: [{ id: "damaged" }] },
  });
  expect(await read({ scope: workspace, status: "error", offset: 100 })).toMatchObject({
    ok: true,
    value: { total: 1, items: [] },
  });
});

it("rejects invalid or ambiguous filtered requests without widening scope on a legacy route", async () => {
  const read = fixture();
  for (const input of [
    { hostId },
    { hostId, status: "failed" },
    { hostId: "other", status: "ready" },
    { hostId, scope, status: "ready" },
    { scope: { ...scope, hostId: "other" }, status: "ready" },
  ]) {
    expect(await read(input)).toMatchObject({ ok: false });
  }
  expect(listArtifacts.input.parse({ scope, status: "error" })).toEqual({ scope });
  expect(aggregateArtifacts.input.parse({ hostId, status: "error" })).toEqual({ hostId });
  expect([listArtifacts.name, aggregateArtifacts.name]).not.toContain(filterArtifacts.name);
});
