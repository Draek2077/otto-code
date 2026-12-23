// OTTO(continuity): this check imports the built server dependencies through tsx.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("the upgrade check reads legacy metadata without writing files and detects a later 0.9 edit", (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "otto-upgrade-check-"));
  t.after(() => rmSync(home, { recursive: true }));
  const projects = joinHome("projects");
  function joinHome(...parts) {
    return path.join(home, ...parts);
  }
  mkdirSync(projects);
  mkdirSync(joinHome("agents", "one"), { recursive: true });
  const dates = { createdAt: "2026-01-01", updatedAt: "2026-01-01", archivedAt: null };
  const project = { ...dates, projectId: "p", displayName: "One", kind: "git", rootPath: home };
  const workspace = {
    ...dates,
    projectId: "p",
    workspaceId: "w",
    displayName: "One",
    kind: "directory",
    cwd: home,
  };
  const legacy = JSON.stringify([workspace]);
  const file = joinHome("projects", "workspaces.json");
  writeFileSync(joinHome("projects", "projects.json"), JSON.stringify([project]));
  writeFileSync(file, legacy);
  writeFileSync(
    joinHome("agents", "one", "chat.json"),
    JSON.stringify({
      ...dates,
      id: "chat",
      workspaceId: "w",
      provider: "codex",
      cwd: home,
    }),
  );
  function inspect(status) {
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "scripts/otto/check-upgrade-home.mjs", home],
      { encoding: "utf8" },
    );
    assert.equal(result.status, status, result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  }
  const before = readdirSync(home, { recursive: true });
  const first = inspect(0);
  assert.equal(first.registry, "legacy");
  assert.equal(first.chats.total, 1);
  assert.equal(first.workspaces, 1);
  assert.deepEqual(readdirSync(home, { recursive: true }), before);
  assert.equal(readFileSync(file, "utf8"), legacy);

  const backup = joinHome("otto-0.9-backup");
  mkdirSync(path.join(backup, "projects"), { recursive: true });
  writeFileSync(path.join(backup, ".complete"), "{}");
  writeFileSync(path.join(backup, "projects", "workspaces.json"), legacy);
  const current = JSON.stringify([
    workspace,
    { ...workspace, workspaceId: "new", projectId: null },
  ]);
  const v2 = joinHome("projects", "workspaces.v2.json");
  writeFileSync(v2, current);
  assert.equal(inspect(0).workspaces, 2);
  const changed = JSON.stringify([{ ...workspace, displayName: "Later change" }]);
  writeFileSync(file, changed);
  assert.match(inspect(1).issues[0], /legacy workspace file differs/);
  assert.equal(readFileSync(file, "utf8"), changed);
  assert.equal(readFileSync(v2, "utf8"), current);
});
