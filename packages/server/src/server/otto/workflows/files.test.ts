import { createTempDir, removeTempDir } from "../../../test-utils/temp-dir.js";
import { realpathSync } from "node:fs";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  lstat,
  link,
  readdir,
  symlink,
} from "node:fs/promises";
import path from "node:path";
import { platform, tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  assertWorkflowId,
  publishWorkflowFile,
  readWorkflowFile,
  retireWorkflowFile,
  workflowDigest,
  workflowDirectory,
  withWorkflowCleanup,
} from "./files.js";

vi.mock("node:os", async (load) => {
  const actual = await load<typeof import("node:os")>();
  return { ...actual, platform: vi.fn(actual.platform) };
});
vi.mock("node:fs/promises", async (load) => {
  const actual = await load<typeof import("node:fs/promises")>();
  return { ...actual, rename: vi.fn(actual.rename) };
});

describe("Workflow file ownership", () => {
  let root: string;
  beforeEach(async () => {
    root = await createTempDir(path.join(tmpdir(), "otto-workflow-files-"), { cleanup: "manual" });
  });
  afterEach(async () => {
    vi.mocked(rename).mockReset();
    vi.mocked(platform).mockReset();
    if (
      // createTempDir returns the native path, including the filesystem's casing on Windows.
      path.dirname(root) !== realpathSync.native(tmpdir()) ||
      realpathSync.native(root) !== root ||
      !path.basename(root).startsWith("otto-workflow-files-")
    )
      throw new Error("Refusing unrelated fixture cleanup");
    await removeTempDir(root);
  });
  test("read discovery creates no directory", async () => {
    const directory = path.join(root, ".otto", "workflows");
    expect(await workflowDirectory(root, directory)).toBe(false);
    expect(await readdir(root)).toEqual([]);
  });
  test("creates only descendants of a trusted root", async () => {
    expect(await workflowDirectory(root, path.join(root, ".otto", "workflows"), true)).toBe(true);
    await expect(workflowDirectory(root, path.dirname(root), true)).rejects.toMatchObject({
      kind: "invalid",
    });
  });
  test("refuses a linked storage directory", async () => {
    const target = path.join(root, "target");
    await mkdir(target);
    const alias = path.join(root, "alias");
    await symlink(target, alias, process.platform === "win32" ? "junction" : "dir");
    await expect(workflowDirectory(root, alias)).rejects.toMatchObject({ kind: "invalid" });
  });
  test.each(["../escape", "a/b", "CON", "nul", "COM1", "CON.txt", ".", "..", ""])(
    "rejects unsafe record identity %s",
    (id) => {
      expect(() => assertWorkflowId(id)).toThrow();
    },
  );
  test("legacy dotted names remain file segments and round-trip without losing their identity", async () => {
    assertWorkflowId("review.v1");
    const file = path.join(root, "review.v1.json");
    await publishWorkflowFile(file, "original", null);
    expect(await readWorkflowFile(file)).toBe("original");
  });
  test("exclusive creation and revisioned replacement preserve complete UTF-8 bytes", async () => {
    const file = path.join(root, "run.json");
    const first = '{"title":"Café"}\r\n';
    const revision = await publishWorkflowFile(file, first, null);
    expect(await readWorkflowFile(file)).toBe(first);
    expect((await lstat(file)).nlink).toBe(1);
    const second = '{"title":"Updated","unknown":7}\n';
    expect(await publishWorkflowFile(file, second, revision)).toBe(workflowDigest(second));
    expect(await readFile(file, "utf8")).toBe(second);
    expect(await readdir(root)).toEqual(["run.json"]);
  });
  test("a Windows sharing violation retries only the staged replacement under its lock", async () => {
    const file = path.join(root, "run.json");
    const revision = await publishWorkflowFile(file, "before", null);
    vi.mocked(platform).mockReturnValue("win32");
    vi.mocked(rename).mockImplementationOnce(async () => {
      expect((await lstat(file + ".otto-lock")).isDirectory()).toBe(true);
      throw Object.assign(new Error("sharing violation"), { code: "EPERM" });
    });
    await expect(publishWorkflowFile(file, "after", revision)).resolves.toBe(
      workflowDigest("after"),
    );
    expect(rename).toHaveBeenCalledTimes(2);
    expect(vi.mocked(rename).mock.calls[0]).toEqual(vi.mocked(rename).mock.calls[1]);
    expect(await readFile(file, "utf8")).toBe("after");
    expect(await readdir(root)).toEqual(["run.json"]);
  });
  test.each(["live", "stage"])(
    "stops when the %s file changes during a sharing violation",
    async (target) => {
      const file = path.join(root, "run.json");
      const revision = await publishWorkflowFile(file, "before", null);
      vi.mocked(platform).mockReturnValue("win32");
      vi.mocked(rename).mockImplementationOnce(async (stage) => {
        await writeFile(target === "live" ? file : stage, "peer");
        throw Object.assign(new Error("sharing violation"), { code: "EBUSY" });
      });
      await expect(publishWorkflowFile(file, "mine", revision)).rejects.toMatchObject({
        kind: "conflict",
      });
      expect(rename).toHaveBeenCalledTimes(1);
      expect(await readFile(file, "utf8")).toBe(target === "live" ? "peer" : "before");
      expect(await readdir(root)).toEqual(["run.json"]);
    },
  );
  test.each([
    ["win32", "EACCES", 6],
    ["win32", "EIO", 1],
    ["linux", "EPERM", 1],
  ] as const)("bounds or refuses %s rename retries for %s", async (os, code, calls) => {
    const file = path.join(root, "run.json");
    const revision = await publishWorkflowFile(file, "before", null);
    vi.mocked(platform).mockReturnValue(os);
    const error = Object.assign(new Error("denied"), { code });
    vi.mocked(rename).mockRejectedValue(error);
    await expect(publishWorkflowFile(file, "mine", revision)).rejects.toBe(error);
    expect(rename).toHaveBeenCalledTimes(calls);
    expect(await readFile(file, "utf8")).toBe("before");
    expect(await readdir(root)).toEqual(["run.json"]);
  });
  test("competing creates admit exactly one writer", async () => {
    const file = path.join(root, "same.json");
    const results = await Promise.allSettled([
      publishWorkflowFile(file, "first", null),
      publishWorkflowFile(file, "second", null),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(["first", "second"]).toContain(await readWorkflowFile(file));
    expect(await readdir(root)).toEqual(["same.json"]);
  });
  test("stale writes preserve a peer's bytes and leave no stage/lock", async () => {
    const file = path.join(root, "record.json");
    const revision = await publishWorkflowFile(file, "before", null);
    await writeFile(file, "peer edit");
    await expect(publishWorkflowFile(file, "mine", revision)).rejects.toMatchObject({
      kind: "conflict",
    });
    expect(await readFile(file, "utf8")).toBe("peer edit");
    expect(await readdir(root)).toEqual(["record.json"]);
  });
  test("never takes over a retained writer lock", async () => {
    const file = path.join(root, "busy.json");
    await mkdir(`${file}.otto-lock`);
    await expect(publishWorkflowFile(file, "new", null)).rejects.toMatchObject({ kind: "busy" });
    expect((await lstat(`${file}.otto-lock`)).isDirectory()).toBe(true);
    expect(await readWorkflowFile(file)).toBeNull();
  });
  test("bounded reads reject linked and oversized records", async () => {
    const file = path.join(root, "record.json");
    await writeFile(file, "a".repeat(100));
    await expect(readWorkflowFile(file, 16)).rejects.toMatchObject({ kind: "invalid" });
    await link(file, path.join(root, "other.json"));
    await expect(readWorkflowFile(file)).rejects.toMatchObject({ kind: "invalid" });
  });
  test("explicit retirement retains exact recovery bytes", async () => {
    const file = path.join(root, "record.json");
    const revision = await publishWorkflowFile(file, "original", null);
    const recovery = await retireWorkflowFile(file, revision);
    expect(path.dirname(recovery)).toBe(path.join(root, ".otto-recovery"));
    expect(await readWorkflowFile(file)).toBeNull();
    expect(await readFile(recovery, "utf8")).toBe("original");
  });
  test("failed retirement preserves changed source", async () => {
    const file = path.join(root, "record.json");
    await writeFile(file, "peer");
    await expect(retireWorkflowFile(file, workflowDigest("old"))).rejects.toMatchObject({
      kind: "conflict",
    });
    expect(await readFile(file, "utf8")).toBe("peer");
  });
  test("cleanup preserves both failures and runs exactly once", async () => {
    const primary = new Error("operation");
    const secondary = new Error("cleanup");
    const release = vi.fn(async () => {
      throw secondary;
    });
    await expect(
      withWorkflowCleanup(async () => {
        throw primary;
      }, release),
    ).rejects.toMatchObject({ errors: [primary, secondary], cause: primary });
    expect(release).toHaveBeenCalledTimes(1);
  });
});
