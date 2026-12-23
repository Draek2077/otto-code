import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { afterEach, expect, it } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pino from "pino";
import { ScheduleStore } from "../schedule/store.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await removeTempDir(root);
});
async function fixture() {
  const scratch = fileURLToPath(new URL("../../../../../.tmp/", import.meta.url));
  await mkdir(scratch, { recursive: true });
  const dir = await createTempDir(path.join(scratch, "schedule-continuity-"), {
    cleanup: "manual",
  });
  roots.push(dir);
  const logger = pino({ level: "silent" });
  const seed = new ScheduleStore(dir, logger);
  const schedule = await seed.create({
    name: "existing Otto schedule",
    prompt: "Review",
    cadence: { type: "every", everyMs: 60000 },
    target: { type: "new-agent", config: { provider: "claude", cwd: dir } },
    status: "active",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    nextRunAt: "2026-01-01T00:01:00Z",
    lastRunAt: null,
    pausedAt: null,
    expiresAt: null,
    maxRuns: null,
    runs: [],
  });
  // An upgrade starts a fresh store, which snapshots the legacy files at first access.
  return {
    store: new ScheduleStore(dir, logger),
    schedule,
    file: path.join(dir, `${schedule.id}.json`),
  };
}
it("preserves Otto schedule and run metadata on a supported schedule rewrite", async () => {
  const { store, schedule, file } = await fixture();
  const historicalRun = {
    id: "run-1",
    scheduledFor: "2026-01-01",
    startedAt: "2026-01-01",
    endedAt: "2026-01-01",
    status: "succeeded",
    agentId: null,
    output: null,
    error: null,
    personalityName: "Reviewer",
    provider: "claude",
    model: "model-1",
    target: { type: "workflow", definitionId: "saved-graph", projectRoot: "project" },
  };
  await writeFile(
    file,
    JSON.stringify({
      ...schedule,
      lastRunPersonalityName: "Reviewer",
      lastRunModel: "model-1",
      runs: [historicalRun],
    }),
  );
  await store.update(schedule.id, (value) => ({ ...value, status: "paused" }));
  const saved = JSON.parse(await readFile(file, "utf8"));
  expect(saved.status).toBe("paused");
  expect(saved.lastRunPersonalityName).toBe("Reviewer");
  expect(saved.lastRunModel).toBe("model-1");
  expect(saved.runs).toEqual([historicalRun]);
  await store.update(schedule.id, (value) => ({ ...value, runs: [] }));
  expect(JSON.parse(await readFile(file, "utf8")).runs).toEqual([]);
});
it.each([
  ["approvalPolicy", "never"],
  ["sandboxMode", "read-only"],
  ["networkAccess", false],
  ["webSearch", false],
  ["extra", { codex: { sandboxMode: "read-only" } }],
] as const)(
  "keeps a schedule using dormant %s settings intact and out of execution",
  async (field, setting) => {
    const { store, schedule, file } = await fixture();
    const config = {
      ...(schedule.target.type === "new-agent" ? schedule.target.config : {}),
      [field]: setting,
    };
    const raw = JSON.stringify({ ...schedule, target: { type: "new-agent", config } });
    await writeFile(file, raw);
    expect(await store.list()).toEqual([]);
    expect(await store.listActive()).toEqual([]);
    await expect(store.get(schedule.id)).rejects.toThrow("awaiting restoration");
    expect(await readFile(file, "utf8")).toBe(raw);
  },
);
it("leaves dormant workflow schedules byte-identical", async () => {
  const { store, schedule, file } = await fixture();
  const raw = JSON.stringify({
    ...schedule,
    target: { type: "workflow", definitionId: "saved-graph", projectRoot: "project" },
  });
  await writeFile(file, raw);
  expect(await store.list()).toEqual([]);
  await expect(store.get(schedule.id)).rejects.toThrow("explicitly select its saved target");
  expect(await readFile(file, "utf8")).toBe(raw);
});

it("refuses to overwrite a dormant policy added after the schedule was cached", async () => {
  const { store, schedule, file } = await fixture();
  expect(await store.get(schedule.id)).toEqual(schedule);
  const changed = JSON.parse(await readFile(file, "utf8"));
  changed.target.config.networkAccess = false;
  const raw = JSON.stringify(changed);
  await writeFile(file, raw);
  await expect(store.update(schedule.id, (row) => ({ ...row, name: "Renamed" }))).rejects.toThrow(
    "networkAccess",
  );
  expect(await readFile(file, "utf8")).toBe(raw);
});

it("forgets a dormant schedule's recovery message after explicit deletion", async () => {
  const { store, schedule, file } = await fixture();
  await writeFile(file, JSON.stringify({ ...schedule, target: { type: "workflow" } }));
  await expect(store.get(schedule.id)).rejects.toThrow("explicitly select its saved target");
  await store.delete(schedule.id);
  expect(await store.get(schedule.id)).toBeNull();
  await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
});

it.each(["agentProfile", "personality"] as const)(
  "reads and preserves a restored %s binding",
  async (field) => {
    const { store, schedule, file } = await fixture();
    const stored = JSON.parse(await readFile(file, "utf8"));
    stored.target.config[field] = "saved-profile";
    await writeFile(file, JSON.stringify(stored));
    const read = await store.get(schedule.id);
    expect(read?.target).toMatchObject({ type: "new-agent", config: { [field]: "saved-profile" } });
    await store.update(schedule.id, (s) => ({ ...s, name: "Renamed" }));
    expect(JSON.parse(await readFile(file, "utf8")).target.config[field]).toBe("saved-profile");
  },
);
