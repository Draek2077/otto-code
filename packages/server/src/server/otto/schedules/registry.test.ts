import { createTempDir, removeTempDir } from "../../../test-utils/temp-dir.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import pino from "pino";
import { afterEach, expect, test, vi } from "vitest";
import {
  FileBackedProjectRegistry,
  createPersistedProjectRecord,
} from "../../workspace-registry.js";
import { ScheduleStores, type ScheduleOrigin } from "./stores.js";
import { ScheduleRegistry } from "./registry.js";
import type { StoredSchedule } from "./types.js";
import { scheduleDigest, ScheduleError } from "./files.js";
import * as scheduleFiles from "./files.js";
import { ScheduleHistory } from "./history.js";
import { deferred } from "../workflows/test-utils/host-fixture.js";
const parent = fileURLToPath(new URL("../../../../../../.tmp/", import.meta.url));
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    const relative = path.relative(parent, root);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative))
      throw new Error("Unexpected Schedule fixture cleanup");
    await removeTempDir(root);
  }
});
async function fixture() {
  await mkdir(parent, { recursive: true });
  const root = await createTempDir(path.join(parent, "schedule-registry-"), { cleanup: "manual" });
  roots.push(root);
  const home = path.join(root, "home");
  const projectRoot = path.join(root, "project");
  await mkdir(home);
  await mkdir(projectRoot);
  const record = createPersistedProjectRecord({
    projectId: "project",
    rootPath: projectRoot,
    kind: "git",
    displayName: "Project",
    createdAt: "now",
    updatedAt: "now",
  });
  const file = path.join(home, "projects.json");
  await writeFile(file, JSON.stringify([record]));
  const metadata = new FileBackedProjectRegistry(file, pino({ level: "silent" })).ottoMetadata;
  const stores = new ScheduleStores({ home, hostId: "host", hostLabel: "Host", metadata });
  const scope = { hostId: "host", projectId: "project" };
  let scans = 0;
  const registry = new ScheduleRegistry({
    stores,
    projects: async () => {
      scans++;
      return [{ projectId: "project" }];
    },
  });
  const origin = await stores.selected(scope);
  return {
    root,
    home,
    projectRoot,
    record,
    file,
    stores,
    scope,
    registry,
    origin,
    scans: () => scans,
  };
}
function draft(origin?: ScheduleOrigin): Omit<StoredSchedule, "id"> {
  return {
    name: "Review",
    prompt: "Review",
    target: { type: "agent", agentId: "00000000-0000-4000-8000-000000000001" },
    cadence: { type: "every", everyMs: 60000 },
    status: "active",
    createdAt: "now",
    updatedAt: "now",
    nextRunAt: null,
    lastRunAt: null,
    pausedAt: null,
    maxRuns: null,
    expiresAt: null,
    runs: [],
    ...(origin
      ? {
          otto: {
            version: 1,
            scope: origin.scope,
            location: origin.location,
            storeKey: origin.storeKey,
          },
        }
      : {}),
  };
}
test("durable creates, edits and deletes notify their scope while unchanged updates stay quiet", async () => {
  const f = await fixture();
  const changed = vi.fn();
  f.registry.ports.changed = changed;
  const created = await f.registry.create(draft(f.origin));
  expect(changed).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenLastCalledWith(f.scope);
  await f.registry.update(created.id, (row) => row);
  expect(changed).toHaveBeenCalledTimes(1);
  await f.registry.update(created.id, (row) => ({ ...row, prompt: "Updated" }));
  expect(changed).toHaveBeenCalledTimes(2);
  await f.registry.delete(created.id);
  expect(changed).toHaveBeenCalledTimes(3);
});
test("existing-clock discovery notifies external file changes once and ignores identical rescans", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const changed = vi.fn();
  f.registry.ports.changed = changed;
  await f.registry.refresh(true);
  expect(changed).not.toHaveBeenCalled();
  const file = path.join(f.origin.directory, `${created.id}.json`);
  await writeFile(file, JSON.stringify({ ...created, name: "External edit" }));
  await f.registry.refresh(true);
  expect(changed).toHaveBeenCalledExactlyOnceWith(f.scope);
  await f.registry.refresh(true);
  expect(changed).toHaveBeenCalledTimes(1);
});

test("an atomic-read conflict does not publish a discovery snapshot missing a valid Schedule", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const before = await f.registry.entry(created.id);
  if (!before) throw new Error("Missing Schedule fixture");
  const validation = vi
    .spyOn(scheduleFiles, "readScheduleFile")
    .mockRejectedValueOnce(
      new ScheduleError("conflict", "Schedule file changed during its bounded read."),
    );
  try {
    await expect(f.registry.refresh(true)).rejects.toMatchObject({ kind: "busy" });
  } finally {
    validation.mockRestore();
  }
  expect((await f.registry.inspectOrigin(before.ref))?.schedule.id).toBe(created.id);
  expect(await f.registry.problems()).toEqual([]);
});

test("discovery cannot overwrite an owned publication with an earlier file snapshot", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const updaterEntered = deferred<void>(),
    allowWrite = deferred<void>();
  const scanEntered = deferred<void>(),
    allowScan = deferred<void>();
  const updating = f.registry.update(created.id, async (row) => {
    updaterEntered.resolve();
    await allowWrite.promise;
    return { ...row, prompt: "New publication" };
  });
  await updaterEntered.promise;
  const validation = vi
    .spyOn(ScheduleHistory.prototype, "validate")
    .mockImplementationOnce(async () => {
      scanEntered.resolve();
      await allowScan.promise;
    });
  try {
    const scanning = f.registry.refresh(true);
    await scanEntered.promise;
    allowWrite.resolve();
    await updating;
    allowScan.resolve();
    await scanning;
  } finally {
    allowWrite.resolve();
    allowScan.resolve();
    validation.mockRestore();
  }
  expect((await f.registry.catalog())[0]?.schedule.prompt).toBe("New publication");
});

test("exact origin inspection waits for its owned publication without joining a library scan", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const entry = await f.registry.entry(created.id);
  if (!entry) throw new Error("Missing inspection fixture");
  const entered = deferred<void>(),
    release = deferred<void>();
  const writing = f.registry.update(created.id, async (row) => {
    entered.resolve();
    await release.promise;
    return { ...row, prompt: "Settled publication" };
  });
  await entered.promise;
  const read = vi.spyOn(scheduleFiles, "readScheduleFile");
  const refreshing = vi.spyOn(f.registry, "refresh");
  let inspected = false;
  const inspection = f.registry.inspectOrigin(entry.ref).then((value) => {
    inspected = true;
    return value;
  });
  try {
    await Promise.resolve();
    expect(inspected).toBe(false);
    expect(read).not.toHaveBeenCalled();
    release.resolve();
    await writing;
    expect((await inspection)?.schedule.prompt).toBe("Settled publication");
    expect(refreshing).not.toHaveBeenCalled();
  } finally {
    release.resolve();
    await writing;
    await inspection;
    read.mockRestore();
    refreshing.mockRestore();
  }
});
test("new project records retain exact origin while changing defaults selects future creates", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const entry = await f.registry.entry(created.id);
  expect(entry?.ref.storeKey).toBe(f.origin.storeKey);
  const defaults = await f.stores.defaults();
  await f.stores.saveDefaults(defaults.revision, "host");
  const host = await f.stores.selected(f.scope);
  const next = await f.registry.create(draft(host));
  expect((await f.registry.entry(next.id))?.ref.location).toBe("host");
  expect((await f.registry.entry(created.id))?.ref.location).toBe("repository");
  expect((await f.registry.list()).map((row) => row.id)).toContain(created.id);
});
test("idle list uses one bounded discovery and mutations update its cache immediately", async () => {
  const f = await fixture();
  await f.registry.list();
  await f.registry.list();
  await f.registry.list();
  expect(f.scans()).toBe(1);
  const created = await f.registry.create(draft(f.origin));
  await f.registry.update(created.id, (row) => ({ ...row, name: "Updated" }));
  expect((await f.registry.list())[0].name).toBe("Updated");
  expect(f.scans()).toBe(1);
});
test("duplicate IDs never enter the runnable list or resolve by arbitrary store order", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const legacy = f.stores.legacy();
  await mkdir(legacy.directory, { recursive: true });
  await writeFile(
    path.join(legacy.directory, `${created.id}.json`),
    JSON.stringify({ ...draft(), id: created.id }),
  );
  await f.registry.refresh(true);
  expect(await f.registry.list()).toEqual([]);
  await expect(f.registry.get(created.id)).rejects.toMatchObject({ kind: "conflict" });
  expect(await f.registry.problems()).toContainEqual(
    expect.objectContaining({ code: "duplicate_id" }),
  );
});

test("display catalog retains duplicate origins for read-only inspection without granting mutations", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const legacy = f.stores.legacy();
  await mkdir(legacy.directory, { recursive: true });
  await writeFile(
    path.join(legacy.directory, `${created.id}.json`),
    JSON.stringify({
      ...draft(),
      id: created.id,
      name: "Legacy source",
    }),
  );
  await f.registry.refresh(true);
  const catalog = await f.registry.catalog();
  expect(catalog).toHaveLength(2);
  expect(catalog.every((entry) => entry.ambiguous)).toBe(true);
  for (const entry of catalog) {
    expect((await f.registry.inspectOrigin(entry.ref))?.schedule.name).toBe(entry.schedule.name);
    await expect(
      f.registry.update(created.id, (row) => ({ ...row, name: "Changed" }), {
        ref: entry.ref,
        expectedRevision: entry.revision,
      }),
    ).rejects.toMatchObject({ kind: "conflict" });
  }
  expect(await f.registry.list()).toEqual([]);
  expect((await f.registry.catalog()).map((entry) => entry.schedule.name).sort()).toEqual([
    "Legacy source",
    "Review",
  ]);
});

test("catalog reads stay cached while exact-origin inspection detects an external edit", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const before = (await f.registry.catalog())[0];
  await writeFile(
    path.join(f.origin.directory, `${created.id}.json`),
    JSON.stringify({ ...created, name: "Peer edit" }),
  );
  expect((await f.registry.catalog())[0].revision).toBe(before.revision);
  expect(f.scans()).toBe(1);
  const fresh = await f.registry.inspectOrigin(before.ref);
  expect(fresh?.schedule.name).toBe("Peer edit");
  expect(fresh?.revision).not.toBe(before.revision);
  await expect(
    f.registry.update(created.id, (row) => ({ ...row, name: "Stale save" }), {
      ref: before.ref,
      expectedRevision: before.revision,
    }),
  ).rejects.toThrow("Schedule changed");
  await expect(
    f.registry.inspectOrigin({ ...before.ref, scope: { ...before.ref.scope, hostId: "foreign" } }),
  ).rejects.toMatchObject({ kind: "conflict" });
});

test("repair acknowledgement is committed atomically with resume and retained in the disk record", async () => {
  const f = await fixture();
  const initial = draft(f.origin);
  if (!initial.otto) throw new Error("Missing fixture origin");
  const created = await f.registry.create({
    ...initial,
    status: "paused",
    otto: {
      ...initial.otto,
      repairReason: "Inspect uncertain work",
    },
  });
  const entry = await f.registry.entry(created.id);
  if (!entry) throw new Error("Missing fixture Schedule");
  const mutation = { ref: entry.ref, expectedRevision: entry.revision };
  await expect(
    f.registry.update(created.id, (row) => ({ ...row, status: "active" }), mutation),
  ).rejects.toMatchObject({ kind: "conflict" });
  expect((await f.registry.entry(created.id))?.revision).toBe(entry.revision);
  await f.registry.update(created.id, (row) => ({ ...row, status: "active" }), {
    ...mutation,
    repairReviewed: true,
  });
  const stored = JSON.parse(
    await readFile(path.join(f.origin.directory, `${created.id}.json`), "utf8"),
  );
  expect(stored.status).toBe("active");
  expect(stored.otto.repairReason).toBeUndefined();
  expect(stored.otto.lastRepairReview).toMatchObject({
    reason: "Inspect uncertain work",
    runId: null,
  });
  expect((await f.registry.list()).map((row) => row.id)).toContain(created.id);
});
test("filename aliases and dormant legacy targets remain untouched diagnostic records", async () => {
  const f = await fixture();
  const legacy = f.stores.legacy();
  await mkdir(legacy.directory, { recursive: true });
  const alias = JSON.stringify({ ...draft(), id: "other" });
  const dormant = JSON.stringify({
    ...draft(),
    id: "dormant",
    target: { type: "workflow", workflowId: "old" },
  });
  await writeFile(path.join(legacy.directory, "alias.json"), alias);
  await writeFile(path.join(legacy.directory, "dormant.json"), dormant);
  expect(await f.registry.list()).toEqual([]);
  expect(await f.registry.problems()).toHaveLength(2);
  expect(await readFile(path.join(legacy.directory, "alias.json"), "utf8")).toBe(alias);
  expect(await readFile(path.join(legacy.directory, "dormant.json"), "utf8")).toBe(dormant);
});

test("diagnostics keep invalid filenames out of refs and redact parser excerpts", async () => {
  const f = await fixture();
  const legacy = f.stores.legacy();
  await mkdir(legacy.directory, { recursive: true });
  await writeFile(path.join(legacy.directory, "bad name.json"), "TOP_SECRET_PARSER_INPUT");
  await writeFile(path.join(legacy.directory, "broken.json"), "TOP_SECRET_PARSER_INPUT");
  expect(await f.registry.list()).toEqual([]);
  const diagnostics = await f.registry.problems();
  expect(
    diagnostics.find((row) => row.message.includes("Invalid Schedule storage"))?.ref,
  ).toBeNull();
  expect(JSON.stringify(diagnostics)).not.toContain("TOP_SECRET");
});
test("queued concurrent CAS permits one originating edit and rejects the stale peer", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const entry = await f.registry.entry(created.id);
  if (!entry) throw new Error("Missing fixture entry");
  const mutation = { ref: entry.ref, expectedRevision: entry.revision };
  const result = await Promise.allSettled([
    f.registry.update(created.id, (row) => ({ ...row, name: "First" }), mutation),
    f.registry.update(created.id, (row) => ({ ...row, name: "Peer" }), mutation),
  ]);
  expect(result.map((row) => row.status)).toEqual(["fulfilled", "rejected"]);
  expect((await f.registry.get(created.id))?.name).toBe("First");
});
test("external editor race refuses publication and preserves peer bytes", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const file = path.join(f.origin.directory, `${created.id}.json`);
  const peer = JSON.stringify({ ...created, name: "External", future: { keep: true } });
  await expect(
    f.registry.update(created.id, async (row) => {
      await writeFile(file, peer);
      return { ...row, name: "Stale" };
    }),
  ).rejects.toMatchObject({ kind: "conflict" });
  expect(await readFile(file, "utf8")).toBe(peer);
});
test("exact revision cannot authorize another host/project/store", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const entry = await f.registry.entry(created.id);
  if (!entry) throw new Error("Missing fixture entry");
  await expect(
    f.registry.update(created.id, (row) => ({ ...row, name: "Wrong host" }), {
      ref: { ...entry.ref, scope: { ...entry.ref.scope, hostId: "other" } },
      expectedRevision: entry.revision,
    }),
  ).rejects.toMatchObject({ kind: "conflict" });
  expect((await f.registry.get(created.id))?.name).toBe("Review");
});
test("legacy writes cannot mutate an extended record and raw unknown fields survive own edits", async () => {
  const f = await fixture();
  const input = draft(f.origin);
  const created = await f.registry.create({
    ...input,
    target: {
      type: "artifact-update",
      source: {
        scope: { hostId: "host", target: { kind: "project", id: "project" } },
        id: "artifact",
        location: "repository",
      },
      designFingerprint: "a".repeat(64),
      update: { type: "data", json: "{}" },
    },
  });
  await expect(
    f.registry.update(created.id, (row) => ({ ...row, name: "Old client" }), { legacyOnly: true }),
  ).rejects.toThrow("updated Otto client");
  const file = path.join(f.origin.directory, `${created.id}.json`);
  await writeFile(file, JSON.stringify({ ...created, future: { keep: true } }));
  await f.registry.update(created.id, (row) => ({ ...row, name: "Own edit" }));
  expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({
    future: { keep: true },
    name: "Own edit",
  });
});
test("delete retains exact recoverable bytes and refuses active runs", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const file = path.join(f.origin.directory, `${created.id}.json`);
  const bytes = await readFile(file, "utf8");
  await f.registry.delete(created.id);
  expect(await f.registry.get(created.id)).toBeNull();
  const recovery = path.join(f.origin.directory, ".otto-recovery");
  const retained = await readdir(recovery);
  expect(retained).toHaveLength(1);
  expect(await readFile(path.join(recovery, retained[0]), "utf8")).toBe(bytes);
  const active = await f.registry.create({
    ...draft(f.origin),
    runs: [
      {
        id: "run",
        scheduledFor: "now",
        startedAt: "now",
        endedAt: null,
        status: "running",
        agentId: null,
        output: null,
        error: null,
      },
    ],
  });
  await expect(f.registry.delete(active.id)).rejects.toMatchObject({ kind: "busy" });
  expect(await f.registry.get(active.id)).not.toBeNull();
});
test("two project bindings to one physical store suppress both owners", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  await writeFile(f.file, JSON.stringify([f.record, { ...f.record, projectId: "peer" }]));
  const registry = new ScheduleRegistry({
    stores: f.stores,
    projects: async () => [{ projectId: "project" }, { projectId: "peer" }],
  });
  expect(await registry.list()).toEqual([]);
  expect(await registry.get(created.id)).toBeNull();
  expect(await registry.problems()).toContainEqual(
    expect.objectContaining({ code: "store_collision" }),
  );
});
test("legacy native name/target upsert retains canonical property-order identity", async () => {
  const f = await fixture();
  const input = draft();
  const target = { agentId: "00000000-0000-4000-8000-000000000001", type: "agent" as const };
  const created = await f.registry.upsertByNameAndTarget("Review", input.target, {
    create: () => input,
    update: (row) => row,
  });
  const next = await f.registry.upsertByNameAndTarget(" Review ", target, {
    create: () => input,
    update: (row) => ({ ...row, prompt: "Updated" }),
  });
  expect(next.id).toBe(created.id);
  expect(next.prompt).toBe("Updated");
  expect(await f.registry.list()).toHaveLength(1);
});

test("concurrent legacy upserts serialize the same canonical identity", async () => {
  const f = await fixture();
  const input = draft();
  const left = f.registry.upsertByNameAndTarget("Review", input.target, {
    create: () => input,
    update: (row) => row,
  });
  const right = f.registry.upsertByNameAndTarget(
    " Review ",
    { agentId: "00000000-0000-4000-8000-000000000001", type: "agent" },
    { create: () => input, update: (row) => row },
  );
  const results = await Promise.all([left, right]);
  expect(results[0].id).toBe(results[1].id);
  expect(results[0].id).toHaveLength(8);
  expect(await f.registry.list()).toHaveLength(1);
});
test("a legacy native record keeps name/target idempotency after its real origin is stamped", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft());
  await f.registry.update(created.id, (row) => ({ ...row, prompt: "Owned write" }));
  expect((await f.registry.entry(created.id))?.schedule.otto?.location).toBe("legacy");
  const create = vi.fn(() => draft());
  const updated = await f.registry.upsertByNameAndTarget("Review", created.target, {
    create,
    update: (row) => ({ ...row, prompt: "Legacy refresh" }),
  });
  expect(updated.id).toBe(created.id);
  expect(updated.prompt).toBe("Legacy refresh");
  expect(create).not.toHaveBeenCalled();
  expect(await f.registry.catalog()).toHaveLength(1);
});
test("an externally activated repair record cannot evade the legacy upsert guard and create a duplicate", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft());
  const origin = f.stores.legacy();
  await writeFile(
    path.join(origin.directory, `${created.id}.json`),
    JSON.stringify({
      ...created,
      otto: {
        version: 1,
        scope: origin.scope,
        location: origin.location,
        storeKey: origin.storeKey,
        repairReason: "Inspect unknown effects",
      },
    }),
  );
  await f.registry.refresh(true);
  expect(await f.registry.list()).toHaveLength(0);
  const create = vi.fn(() => draft());
  await expect(
    f.registry.upsertByNameAndTarget("Review", created.target, { create, update: (row) => row }),
  ).rejects.toThrow("inspect and review");
  expect(create).not.toHaveBeenCalled();
  expect(await f.registry.catalog()).toHaveLength(1);
});
test("a legacy no-op never materializes origin metadata or rewrites retained source bytes", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft());
  const file = path.join(f.stores.legacy().directory, `${created.id}.json`);
  const before = await readFile(file, "utf8");
  expect((await f.registry.update(created.id, (row) => row))?.otto).toBeUndefined();
  expect(await readFile(file, "utf8")).toBe(before);
});
test("transfer fencing shares the claim queue and remains non-executable after a fresh registry scan", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const source = await f.registry.entry(created.id);
  if (!source?.schedule.otto) throw new Error("Missing transfer source");
  const entered = deferred<void>();
  const release = deferred<void>();
  const target = { ...source.ref, location: "host" as const, storeKey: "destination" };
  const transfer = f.registry.transferRecord(
    source.ref,
    source.revision,
    "transfer-1",
    async (entry) => {
      entered.resolve();
      await release.promise;
      const next: StoredSchedule = {
        ...entry.schedule,
        status: "paused",
        nextRunAt: null,
        otto: {
          ...source.schedule.otto!,
          transfer: {
            operationId: "transfer-1",
            operation: "move",
            phase: "pending",
            role: "source",
            peer: target,
          },
        },
      };
      return f.registry.publishTransfer(
        entry.origin,
        JSON.stringify(next),
        scheduleDigest(entry.bytes),
      );
    },
  );
  await entered.promise;
  const updater = vi.fn((row: StoredSchedule) => ({ ...row, status: "active" as const }));
  const queued = f.registry.update(created.id, updater).catch((error: unknown) => error);
  release.resolve();
  await transfer;
  expect(await queued).toMatchObject({ kind: "busy" });
  expect(updater).not.toHaveBeenCalled();
  await f.registry.refresh(true);
  expect(await f.registry.list()).toHaveLength(0);
  expect((await f.registry.inspectOrigin(source.ref))?.schedule.otto?.transfer?.operationId).toBe(
    "transfer-1",
  );
});

test("unknown nested legacy fields survive edits while deliberate known removals and retargeting still apply", async () => {
  const f = await fixture();
  const created = await f.registry.create({
    ...draft(f.origin),
    target: {
      type: "new-agent",
      config: { provider: "fixture", cwd: f.projectRoot, systemPrompt: "Known prompt" },
    },
  });
  if (created.target.type !== "new-agent") throw new Error("Expected new-agent fixture");
  const file = path.join(f.origin.directory, `${created.id}.json`);
  await writeFile(
    file,
    JSON.stringify({
      ...created,
      target: {
        ...created.target,
        futureTarget: { keep: true },
        config: { ...created.target.config, futureConfig: { keep: true } },
      },
    }),
  );
  await f.registry.update(created.id, (row) => {
    if (row.target.type !== "new-agent") throw new Error("Expected new-agent fixture");
    const config = { ...row.target.config };
    delete config.systemPrompt;
    return { ...row, name: "Edited", target: { ...row.target, config } };
  });
  const edited = JSON.parse(await readFile(file, "utf8"));
  expect(edited.target.config.futureConfig).toEqual({ keep: true });
  expect(edited.target.futureTarget).toEqual({ keep: true });
  expect(edited.target.config).not.toHaveProperty("systemPrompt");
  await f.registry.update(created.id, (row) => ({
    ...row,
    target: { type: "agent", agentId: "00000000-0000-4000-8000-000000000001" },
  }));
  const retargeted = JSON.parse(await readFile(file, "utf8"));
  expect(retargeted.target).toEqual({
    type: "agent",
    agentId: "00000000-0000-4000-8000-000000000001",
  });
});

test("a changed canonical project root cannot redirect a cached Schedule claim", async () => {
  const f = await fixture();
  const created = await f.registry.create(draft(f.origin));
  const peer = path.join(f.root, "other-project-root");
  await mkdir(peer);
  await writeFile(f.file, JSON.stringify([{ ...f.record, rootPath: peer }]));
  await expect(
    f.registry.update(created.id, (row) => ({ ...row, name: "Redirected" })),
  ).rejects.toMatchObject({ kind: "conflict" });
  expect(
    JSON.parse(await readFile(path.join(f.origin.directory, `${created.id}.json`), "utf8")).name,
  ).toBe("Review");
});
