import { createTempDirSync, removeTempDirSync } from "../../test-utils/temp-dir.js";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadPersistedConfig } from "../persisted-config.js";
import {
  OTTO_HOME_SNAPSHOT_DIRNAME,
  ensureOttoHomeSnapshot,
  publishHomeSnapshot,
} from "./home-snapshot.js";

const roots: string[] = [];

function tempRoot(): string {
  const root = createTempDirSync(path.join(tmpdir(), "otto-home-snapshot-"), { cleanup: "manual" });
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) removeTempDirSync(root);
});

const otto09Projects = [
  { projectId: "p1", kanban: { adapter: "github", boardId: "7" }, knowledgeLocation: "repo" },
];

describe("Otto 0.9 home snapshot", () => {
  it("copies Paseo-owned stores unchanged before the first load", () => {
    const home = tempRoot();
    writeFileSync(path.join(home, "config.json"), '{ "version": 1 }\n');
    mkdirSync(path.join(home, "projects"));
    writeFileSync(path.join(home, "projects", "projects.json"), JSON.stringify(otto09Projects));

    loadPersistedConfig(home);

    const backup = path.join(home, OTTO_HOME_SNAPSHOT_DIRNAME, "projects", "projects.json");
    expect(JSON.parse(readFileSync(backup, "utf8"))).toEqual(otto09Projects);
  });

  it("takes the snapshot once", () => {
    const home = tempRoot();
    writeFileSync(path.join(home, "config.json"), '{ "version": 1 }\n');
    ensureOttoHomeSnapshot(home);
    writeFileSync(path.join(home, "config.json"), '{ "version": 1, "later": true }\n');
    ensureOttoHomeSnapshot(home);

    const backup = path.join(home, OTTO_HOME_SNAPSHOT_DIRNAME, "config.json");
    expect(readFileSync(backup, "utf8")).toBe('{ "version": 1 }\n');
  });

  it("takes no snapshot of a new home", () => {
    const home = path.join(tempRoot(), "new-home");
    loadPersistedConfig(home);
    ensureOttoHomeSnapshot(home);
    expect(existsSync(path.join(home, OTTO_HOME_SNAPSHOT_DIRNAME))).toBe(false);
  });
});

it("backs up existing stores even when config.json is missing", () => {
  const root = tempRoot();
  mkdirSync(path.join(root, "projects"));
  const file = path.join("projects", "projects.json");
  const original = JSON.stringify(otto09Projects);
  writeFileSync(path.join(root, file), original);
  loadPersistedConfig(root);
  expect(readFileSync(path.join(root, OTTO_HOME_SNAPSHOT_DIRNAME, file), "utf8")).toBe(original);
  expect(existsSync(path.join(root, OTTO_HOME_SNAPSHOT_DIRNAME, ".complete"))).toBe(true);
});
it("never certifies an interrupted 0.9 backup or overwrites earlier recovery bytes", () => {
  const root = tempRoot();
  const backup = path.join(root, OTTO_HOME_SNAPSHOT_DIRNAME);
  mkdirSync(backup);
  writeFileSync(path.join(backup, "config.json"), "partial");
  writeFileSync(path.join(root, "config.json"), '{"version":1}');
  expect(() => loadPersistedConfig(root)).toThrow("Incomplete Otto");
  expect(readFileSync(path.join(backup, "config.json"), "utf8")).toBe("partial");
  expect(existsSync(path.join(backup, ".complete"))).toBe(false);
  expect(existsSync(path.join(root, ".otto-0.10-initialized"))).toBe(false);
});

it("retries a transient Windows sharing violation without recopying or replacing a snapshot", () => {
  const home = tempRoot();
  const pending = path.join(home, "pending");
  const destination = path.join(home, OTTO_HOME_SNAPSHOT_DIRNAME);
  mkdirSync(pending);
  writeFileSync(path.join(pending, "config.json"), "preserved");
  let attempts = 0;
  publishHomeSnapshot(pending, destination, "win32", (from, to) => {
    if (++attempts === 1) throw Object.assign(new Error("sharing violation"), { code: "EPERM" });
    renameSync(from, to);
  });
  expect(attempts).toBe(2);
  expect(readFileSync(path.join(destination, "config.json"), "utf8")).toBe("preserved");
});

it("does not retry onto another incomplete backup", () => {
  const home = tempRoot();
  const destination = path.join(home, OTTO_HOME_SNAPSHOT_DIRNAME);
  const denied = Object.assign(new Error("already exists"), { code: "EPERM" });
  let attempts = 0;
  expect(() =>
    publishHomeSnapshot(path.join(home, "pending"), destination, "win32", () => {
      attempts++;
      mkdirSync(destination);
      throw denied;
    }),
  ).toThrow(denied);
  expect(attempts).toBe(1);
});
