const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { EventEmitter } = require("node:events");
const { createRequire } = require("node:module");
const path = require("node:path");
const { test } = require("node:test");
const { setImmediate } = require("node:timers/promises");
const vm = require("node:vm");
const { boundMetroCacheStores } = require("./metro-resource-policy.cjs");

test("Windows reads cannot trigger a package.json rebuild, but edits and replacements can", async () => {
  const filename = require.resolve("@expo/metro-file-map/build/watchers/FallbackWatcher");
  const localRequire = createRequire(filename);
  const root = path.resolve("fixture");
  const file = "package.json";
  let stats = {
    dev: 1,
    ino: 2,
    birthtimeMs: 3,
    size: 4,
    mtimeMs: 5,
    ctimeMs: 6,
    atimeMs: 7,
    isSymbolicLink: () => false,
    isFile: () => true,
    isDirectory: () => false,
  };
  let notify;
  const watcherHandle = new EventEmitter();
  watcherHandle.close = () => watcherHandle.emit("close");
  const watcherModule = {};
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    exports: watcherModule,
    process: { nextTick: process.nextTick },
    setTimeout: queueMicrotask,
    clearTimeout,
    require(name) {
      if (name === "os") return { platform: () => "win32" };
      if (name === "fs")
        return {
          promises: { lstat: async () => ({ ...stats, mtime: new Date(stats.mtimeMs) }) },
          watch(_dir, _options, handler) {
            notify = handler;
            return watcherHandle;
          },
        };
      if (name === "walker")
        return () => {
          const walk = new EventEmitter();
          walk.filterDir = () => {};
          queueMicrotask(() => {
            walk.emit("file", path.join(root, file), stats);
            walk.emit("end");
          });
          return walk;
        };
      return localRequire(name);
    },
  });
  const watcher = new watcherModule.default(root, {});
  const events = [];
  watcher.onFileEvent((event) => events.push(event.event));
  await watcher.startWatching();
  const change = async (fields, event = "change") => {
    stats = { ...stats, ...fields };
    notify(event, file);
    await setImmediate();
  };
  await change({ atimeMs: 10 });
  await change({ atimeMs: 11 });
  assert.deepEqual(events, []);
  await change({ atimeMs: 12, mtimeMs: 12 });
  await change({ atimeMs: 13, ctimeMs: 13 });
  await change({ atimeMs: 14, ino: 9 });
  await change({ atimeMs: 15, size: 8 });
  await change({ atimeMs: 16 }, "rename");
  await change({ atimeMs: 17 });
  assert.deepEqual(events, Array(5).fill("touch"));
  await watcher.stopWatching();
});

// Drive the installed Expo worker as Windows even on Linux CI. Keep the fake
// filesystem local to this module so concurrent tests use the real filesystem.
function fileMapWorker(readFile) {
  const exports = {};
  const filename = require.resolve("@expo/metro-file-map/build/worker");
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), {
    exports,
    process: { platform: "win32" },
    require: (name) => {
      if (name === "fs" || name === "node:fs") return { promises: { readFile } };
      return require(name);
    },
  });
  return new exports.Worker({});
}

function trackIO() {
  let active = 0;
  let peak = 0;
  let calls = 0;
  return {
    async run(key) {
      calls++;
      peak = Math.max(peak, ++active);
      await setImmediate();
      active--;
      if (key === "missing") throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return Buffer.from(key);
    },
    verify(expected) {
      assert.equal(active, 0);
      assert.equal(calls, expected);
      assert.ok(peak > 1 && peak <= 64, `Peak simultaneous operations: ${peak}`);
    },
  };
}

test("Expo lazy file reads share a Windows limit and return the original content and hash", async () => {
  const io = trackIO();
  const worker = fileMapWorker(io.run);
  const jobs = Array.from({ length: 512 }, (_, index) => {
    const filePath = `source-${index}.ts`;
    return worker.processFile({
      filePath,
      pluginsToRun: [],
      computeSha1: true,
      maybeReturnContent: true,
    });
  });
  const results = await Promise.all(jobs);
  io.verify(jobs.length);
  for (const [index, result] of results.entries()) {
    assert.equal(result.content.toString(), `source-${index}.ts`);
    assert.equal(result.sha1, createHash("sha1").update(result.content).digest("hex"));
  }
});

test("one failed source read rejects once and leaves capacity for subsequent reads", async () => {
  const io = trackIO();
  const worker = fileMapWorker(io.run);
  const read = (filePath) =>
    worker.processFile({ filePath, pluginsToRun: [], computeSha1: true, maybeReturnContent: true });
  await assert.rejects(read("missing"), { code: "ENOENT" });
  // node:test also fails this case if a separate hash promise rejects unhandled.
  await setImmediate();
  assert.equal((await read("next")).content.toString(), "next");
});

test("Windows cache hits and writes share a limit and preserve the store receiver", async () => {
  const io = trackIO();
  class Store {
    #run = io.run;
    get(key) {
      return this.#run(key);
    }
    set(key, value) {
      return this.#run(key + value);
    }
    clear() {
      return "cleared";
    }
  }
  const stores = [new Store(), new Store()];
  assert.equal(boundMetroCacheStores(stores, "linux"), stores);
  const [first, second] = boundMetroCacheStores(stores, "win32");
  const jobs = Array.from({ length: 512 }, (_, index) =>
    index % 2 ? first.get(String(index)) : second.set("", String(index)),
  );
  await assert.rejects(first.get("missing"), { code: "ENOENT" });
  const results = await Promise.all(jobs);
  io.verify(jobs.length + 1);
  for (const [index, result] of results.entries()) assert.equal(result.toString(), String(index));
  assert.equal(second.clear(), "cleared");
});
