import { expect, test, vi } from "vitest";
import { PreviewActions } from "./action-model";
import { launchLabel, commandToStart, previewEntries, type PreviewCommand } from "./inventory";
import type { PreviewServer } from "@getpaseo/plugin/otto/preview";

test("the launch label only simplifies a complete, plain argument list", () => {
  expect(launchLabel('"npm" "run" "dev"')).toBe("npm run dev");
  for (const exact of ['"node" "my file.js"', '"npm" "$HOST"', '"cli" ""', "npm run dev"])
    expect(launchLabel(exact)).toBe(exact);
});

const command: PreviewCommand = {
  name: "web",
  port: 4321,
  command: "npm run dev",
  url: "http://localhost:4321",
  commandRevision: "a".repeat(64),
};
const running: PreviewServer = {
  id: "server",
  name: command.name,
  port: command.port,
  url: command.url,
  cwd: "/project",
  pid: 211,
  managed: true,
  status: "ready",
  browserId: null,
  error: null,
};

test("a launch and its live process share one entry without losing earlier runs", () => {
  const previous: PreviewServer = { ...running, id: "previous", status: "stopped" };
  const rows = previewEntries([command], [running, previous]);
  expect(rows.map((row) => [row.command?.name, row.server?.id])).toEqual([
    ["web", "server"],
    [undefined, "previous"],
  ]);
  expect(previewEntries([command], [previous])[0].id).toBe("previous");
  expect(previewEntries([], [previous])[0].id).toBe("previous");
});

test("a port or name change never puts the wrong launch command beside a tracked process", () => {
  const renamed = { ...running, name: "docs", managed: false, id: "ext:4321" };
  const moved = { ...running, port: 5000 };
  const rows = previewEntries([command], [renamed, moved]);
  expect(rows).toHaveLength(3);
  expect(rows[0].server).toBeNull();
  expect(rows[1].command).toBeNull();
  expect(rows[2].command).toBeNull();
});

test("only offer another start when there is no active or uncertain process", () => {
  const failed: PreviewServer = { ...running, status: "error" };
  expect(commandToStart(previewEntries([command], [running])[0])).toBeNull();
  expect(commandToStart(previewEntries([command], [failed])[0])).toBeNull();
  expect(commandToStart(previewEntries([command], [{ ...failed, pid: null }])[0])).toBe(command);
  expect(commandToStart(previewEntries([command], [])[0])).toBe(command);
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
test("opening the UI is inert; duplicate confirmed actions serialize and publish success", async () => {
  const model = new PreviewActions(),
    result = deferred<string>();
  const request = vi.fn(() => result.promise),
    refresh = vi.fn(async () => {});
  expect(request).not.toHaveBeenCalled();
  model.activate();
  const first = model.run(async () => true, request, refresh);
  await Promise.resolve();
  expect(model.getSnapshot().busy).toBe(true);
  await model.run(async () => true, request, refresh);
  expect(request).toHaveBeenCalledTimes(1);
  result.resolve("Tracked");
  await first;
  expect(model.getSnapshot()).toEqual({ busy: false, error: "", notice: "Tracked" });
  expect(refresh).toHaveBeenCalledTimes(1);
});
test("declining a lifecycle confirmation never sends the write", async () => {
  const model = new PreviewActions();
  model.activate();
  const request = vi.fn(async () => "Started");
  await model.run(
    async () => false,
    request,
    async () => {},
  );
  expect(request).not.toHaveBeenCalled();
  expect(model.getSnapshot().busy).toBe(false);
});
test("a confirmation from a hidden opening cannot launch after reactivation", async () => {
  const model = new PreviewActions(),
    confirm = deferred<boolean>();
  const hide = model.activate(),
    request = vi.fn(async () => "Started");
  const pending = model.run(
    () => confirm.promise,
    request,
    async () => {},
  );
  hide();
  model.activate();
  confirm.resolve(true);
  await pending;
  expect(request).not.toHaveBeenCalled();
});
test("hidden in-flight writes keep the duplicate latch until settlement and never refresh late", async () => {
  const model = new PreviewActions(),
    result = deferred<string>();
  const hide = model.activate(),
    request = vi.fn(() => result.promise),
    refresh = vi.fn(async () => {});
  const pending = model.run(async () => true, request, refresh);
  await Promise.resolve();
  hide();
  model.activate();
  await model.run(async () => true, request, refresh);
  expect(request).toHaveBeenCalledTimes(1);
  result.resolve("Started");
  await pending;
  expect(model.getSnapshot()).toEqual({ busy: false, notice: "", error: "" });
  expect(refresh).not.toHaveBeenCalled();
});
test("a failed host operation shows recovery without leaking raw errors or retrying", async () => {
  const model = new PreviewActions();
  model.activate();
  const request = vi.fn(async (): Promise<string> => {
    throw new Error("PRIVATE_KEY=secret");
  });
  await model.run(
    async () => true,
    request,
    async () => {},
  );
  expect(request).toHaveBeenCalledTimes(1);
  expect(model.getSnapshot().error).toContain("Refresh the servers");
  expect(JSON.stringify(model.getSnapshot())).not.toContain("PRIVATE_KEY");
});
