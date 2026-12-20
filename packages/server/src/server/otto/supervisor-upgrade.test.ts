import { spawnSync } from "node:child_process";
import { readFile, readdir, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { createTempDir } from "../../test-utils/temp-dir.js";

const script = fileURLToPath(new URL("../../../scripts/supervisor-entrypoint.ts", import.meta.url));

function tryStartup(home: string) {
  // Invalid JSON prevents any worker from being launched even if lock admission regresses.
  const cleanEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(PASEO|OTTO)_/i.test(key)),
  );
  return spawnSync(process.execPath, ["--import", "tsx", script], {
    cwd: fileURLToPath(new URL("../../../", import.meta.url)),
    env: { ...cleanEnv, HOME: home, USERPROFILE: home, OTTO_HOME: home },
    encoding: "utf8",
  });
}

test("a live Otto 0.9 lock blocks migration even when its heartbeat is old", async () => {
  const home = await createTempDir("otto-locked-upgrade-");
  const lock = path.join(home, "otto.pid");
  const payload = JSON.stringify({
    pid: process.pid,
    startedAt: new Date().toISOString(),
    hostname: "test",
    uid: process.getuid?.() ?? 0,
    listen: "127.0.0.1:6868",
    heartbeat: true,
  });
  await writeFile(lock, payload);
  await utimes(lock, 0, 0);
  await writeFile(path.join(home, "config.json"), "{");
  const child = tryStartup(home);
  expect(child.status).toBe(1);
  expect(child.stderr).toContain("Another Otto daemon is already running");
  expect(await readFile(lock, "utf8")).toBe(payload);
  expect(await readFile(path.join(home, "config.json"), "utf8")).toBe("{");
  expect(await readdir(home)).not.toContain("otto-0.9-backup");
  expect(await readdir(home)).not.toContain(".otto-0.10-initialized");
}, 30000);

test("failed first-load migration gives up its lock without rewriting the source", async () => {
  const home = await createTempDir("otto-rejected-upgrade-");
  await writeFile(path.join(home, "config.json"), "{");
  const child = tryStartup(home);
  expect(child.status).toBe(1);
  expect(child.stderr).toContain("Invalid JSON");
  expect(await readdir(home)).not.toContain("otto.pid");
  expect(await readFile(path.join(home, "config.json"), "utf8")).toBe("{");
  expect(await readFile(path.join(home, "otto-0.9-backup", "config.json"), "utf8")).toBe("{");
}, 30000);
