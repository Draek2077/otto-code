// OTTO(identity): supervise only the disposable Otto home and read its own readiness file.
import { OTTO_DAEMON_PID_FILENAME } from "@getpaseo/protocol/otto/identity";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { removeTempDir } from "../../test-utils/temp-dir.js";
import { readDaemonInstance } from "../daemon-files.js";
import type { DaemonLifecycleIntent } from "../bootstrap.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestPaseoDaemon } from "../test-utils/paseo-daemon.js";

const REPO_ROOT = fileURLToPath(new URL("../../../../../", import.meta.url));
const SUPERVISOR_ENTRYPOINT = fileURLToPath(
  new URL("../../../scripts/supervisor-entrypoint.ts", import.meta.url),
);

async function writePlugin(root: string, id: string, serverSource: string): Promise<string> {
  const dir = path.join(root, id);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, "paseo-plugin.json"),
    JSON.stringify({ id, requirements: { paseo: ">=0.8.0" } }),
  );
  await writeFile(path.join(dir, "index.server.ts"), serverSource);
  return dir;
}

const HEALTHY_RPC_PLUGIN = `
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const pingRpc = defineRpc({ name: "ping", input: z.object({}), output: z.object({ ok: z.boolean() }) });
const crashRpc = defineRpc({ name: "crash", input: z.object({}), output: z.object({ ok: z.boolean() }) });

export default function contribute(server) {
  server.handle(pingRpc, async () => ({ ok: true }));
  server.handle(crashRpc, async () => {
    setTimeout(() => process.exit(42), 20);
    return { ok: true };
  });
  return () => {};
}
`;

test("refuses startup when an enabled required plugin has pluginsEnabled false", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "paseo-req-off-"));
  try {
    const pluginDir = await writePlugin(root, "guard", HEALTHY_RPC_PLUGIN);
    await expect(
      createTestPaseoDaemon({
        daemonVersion: "0.20.4",
        pluginsEnabled: false,
        plugins: {
          guard: { source: "directory", path: pluginDir, enabled: true, required: true },
        },
      }),
    ).rejects.toThrow(
      /Required plugin failed to start because plugins are disabled: guard.*"otto daemon config set pluginsEnabled true".*"otto plugin unrequire guard --offline"/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

test("refuses startup when an enabled required plugin fails to load, and allows disabled required entries", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "paseo-req-boot-fail-"));
  try {
    const brokenDir = await writePlugin(
      root,
      "broken-guard",
      `export default function contribute() { throw new Error("missing sandbox binary"); }`,
    );
    await expect(
      createTestPaseoDaemon({
        daemonVersion: "0.20.4",
        pluginsEnabled: true,
        plugins: {
          "broken-guard": {
            source: "directory",
            path: brokenDir,
            enabled: true,
            required: true,
          },
        },
      }),
    ).rejects.toThrow(/Required plugin failed to start: broken-guard.*missing sandbox binary/);

    // A disabled plugin entry does not block startup even if marked required on disk.
    const daemon = await createTestPaseoDaemon({
      daemonVersion: "0.20.4",
      pluginsEnabled: false,
      plugins: {
        "broken-guard": {
          source: "directory",
          path: brokenDir,
          enabled: false,
          required: true,
        },
      },
    });
    await daemon.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

test("required plugin RPC validation, reload behavior, intentional disable/remove, and runtime crash vs optional crash", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "paseo-req-lifecycle-"));
  const fatalIntents: DaemonLifecycleIntent[] = [];
  const daemon = await createTestPaseoDaemon({
    daemonVersion: "0.20.4",
    pluginsEnabled: true,
    onLifecycleIntent: (intent) => {
      fatalIntents.push(intent);
    },
  });
  const client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    appVersion: "0.20.4",
  });
  try {
    const guardDir = await writePlugin(root, "guard", HEALTHY_RPC_PLUGIN);
    const optionalDir = await writePlugin(root, "optional", HEALTHY_RPC_PLUGIN);
    await client.connect();
    await client.installDirectoryPlugin(guardDir);
    await client.installDirectoryPlugin(optionalDir);

    // Non-required plugin crash does not kill the daemon.
    await client.invokePluginRpc("optional", "crash", {});
    await expect
      .poll(async () => (await client.listPlugins()).find((p) => p.id === "optional")?.status)
      .toBe("failed");
    expect(fatalIntents).toEqual([]);

    // Cannot mark a failed plugin as required (via plugin.set_required or patchDaemonConfig).
    await expect(client.setPluginRequired("optional", true)).rejects.toThrow(
      /Cannot mark failed plugin "optional" as required/,
    );
    await expect(
      client.patchDaemonConfig({
        plugins: {
          guard: { source: "directory", path: guardDir, enabled: true },
          optional: { source: "directory", path: optionalDir, enabled: true, required: true },
        },
      }),
    ).rejects.toThrow(/Cannot change required flag for plugin "optional" via daemon config patch/);

    // Mark guard as required.
    const requiredItem = await client.setPluginRequired("guard", true);
    expect(requiredItem.required).toBe(true);

    // Cannot clear or modify a required plugin via patchDaemonConfig.
    await expect(
      client.patchDaemonConfig({
        plugins: {
          guard: { source: "directory", path: guardDir, enabled: true },
          optional: { source: "directory", path: optionalDir, enabled: true },
        },
      }),
    ).rejects.toThrow(/Cannot change required flag for plugin "guard" via daemon config patch/);

    // Cannot turn off pluginsEnabled while a required plugin is enabled.
    await expect(client.patchDaemonConfig({ pluginsEnabled: false })).rejects.toThrow(
      /Cannot disable plugins while required plugins are enabled: guard/,
    );

    // Syntax error during reload of a required plugin keeps the previous live process running.
    const originalSource = await readFile(path.join(guardDir, "index.server.ts"), "utf8");
    await writeFile(path.join(guardDir, "index.server.ts"), "export default function ( { broken");
    await expect(client.reloadPlugin("guard")).rejects.toThrow();
    expect(fatalIntents).toEqual([]);
    await expect(client.invokePluginRpc("guard", "ping", {})).resolves.toEqual({ ok: true });

    // Restore valid source; intentional disable clears required and does NOT trigger fatal exit.
    await writeFile(path.join(guardDir, "index.server.ts"), originalSource);
    const disabled = await client.disablePlugin("guard");
    expect(disabled.enabled).toBe(false);
    expect(disabled.required).toBe(false);
    expect(fatalIntents).toEqual([]);

    // Cannot mark a disabled plugin as required.
    await expect(client.setPluginRequired("guard", true)).rejects.toThrow(
      /Cannot mark disabled plugin "guard" as required/,
    );

    // Re-enable, mark required again, and verify runtime crash triggers fatal lifecycle intent.
    await client.enablePlugin("guard");
    await client.setPluginRequired("guard", true);
    await client.invokePluginRpc("guard", "crash", {});
    await expect.poll(() => fatalIntents.length, { timeout: 10_000 }).toBe(1);
    expect(fatalIntents[0]).toMatchObject({
      type: "fatal",
      keepTerminals: false,
      reason: expect.stringContaining('Required plugin "guard" stopped unexpectedly'),
    });
  } finally {
    await client.close();
    await daemon.close();
    await rm(root, { recursive: true, force: true });
  }
}, 90_000);

test("reload of a required plugin fails closed if the new process throws during initialization", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "paseo-req-reload-init-"));
  const fatalIntents: DaemonLifecycleIntent[] = [];
  const daemon = await createTestPaseoDaemon({
    daemonVersion: "0.20.4",
    pluginsEnabled: true,
    onLifecycleIntent: (intent) => {
      fatalIntents.push(intent);
    },
  });
  const client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    appVersion: "0.20.4",
  });
  try {
    const guardDir = await writePlugin(root, "guard", HEALTHY_RPC_PLUGIN);
    await client.connect();
    await client.installDirectoryPlugin(guardDir);
    await client.setPluginRequired("guard", true);

    // Valid TypeScript that passes compilation, then throws at runtime during initialize.
    await writeFile(
      path.join(guardDir, "index.server.ts"),
      `export default function contribute() { throw new Error("init failed after stop"); }`,
    );
    await expect(client.reloadPlugin("guard")).rejects.toThrow(/init failed after stop/);
    expect(fatalIntents).toHaveLength(1);
    expect(fatalIntents[0]).toMatchObject({
      type: "fatal",
      keepTerminals: false,
      reason: expect.stringContaining('Required plugin "guard"'),
    });
  } finally {
    await client.close();
    await daemon.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

test("intentional remove of a required plugin does not trigger fatal daemon exit", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "paseo-req-remove-"));
  const fatalIntents: DaemonLifecycleIntent[] = [];
  const daemon = await createTestPaseoDaemon({
    daemonVersion: "0.20.4",
    pluginsEnabled: true,
    onLifecycleIntent: (intent) => {
      fatalIntents.push(intent);
    },
  });
  const client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    appVersion: "0.20.4",
  });
  try {
    const guardDir = await writePlugin(root, "guard", HEALTHY_RPC_PLUGIN);
    await client.connect();
    await client.installDirectoryPlugin(guardDir);
    await client.setPluginRequired("guard", true);
    await client.removePlugin("guard");
    expect(await client.listPlugins()).toEqual([]);
    expect(fatalIntents).toEqual([]);
  } finally {
    await client.close();
    await daemon.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);

// OTTO(test): cold TSX startup on Windows can take as long as the terminal worker supervisor.
const STARTUP_MS = process.platform === "win32" ? 90_000 : 60_000;
const EXIT_MS = 20_000;
const SUPERVISED_TEST_MS = STARTUP_MS + EXIT_MS * 2 + 30_000;

async function exerciseRequiredPlugin(id: string, source: string, crashAtRuntime: boolean) {
  const root = await mkdtemp(path.join(tmpdir(), "paseo-req-supervisor-"));
  const paseoHome = path.join(root, "home");
  await mkdir(paseoHome, { recursive: true });
  const pluginDir = await writePlugin(root, id, source);
  await writeFile(
    path.join(paseoHome, "config.json"),
    JSON.stringify({
      version: 1,
      daemon: { listen: "127.0.0.1:0", relay: { enabled: false } },
      pluginsEnabled: true,
      plugins: {
        [id]: { source: "directory", path: pluginDir, enabled: true, required: true },
      },
    }),
  );

  const cleanEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("PASEO_") && !key.startsWith("OTTO_"),
    ),
  );
  // Windows cannot deliver a graceful SIGTERM with ChildProcess.kill. Disconnecting
  // this fixture's private pipe invokes the supervisor's own worker shutdown path.
  const onDisconnect = "process.once('disconnect', () => process.emit('SIGTERM'));";
  const supervisor = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      `data:text/javascript,${encodeURIComponent(onDisconnect)}`,
      SUPERVISOR_ENTRYPOINT,
      "--dev",
      "--no-relay",
    ],
    {
      cwd: REPO_ROOT,
      env: {
        ...cleanEnv,
        HOME: root,
        USERPROFILE: root,
        OTTO_HOME: paseoHome,
        PASEO_HOME: paseoHome,
        PASEO_LISTEN: "127.0.0.1:0",
        PASEO_RELAY_ENABLED: "false",
        PASEO_NODE_INSPECT: "0",
        PASEO_LOCAL_SPEECH_AUTO_DOWNLOAD: "0",
        PASEO_DICTATION_ENABLED: "0",
        PASEO_VOICE_MODE_ENABLED: "0",
        CI: "true",
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      windowsHide: true,
    },
  );

  let output = "";
  const capture = (chunk: unknown) => {
    output += String(chunk);
  };
  supervisor.stdout?.on("data", capture);
  supervisor.stderr?.on("data", capture);
  supervisor.on("error", capture);
  // The process can exit before the RPC client has finished disconnecting.
  let closed = false;
  supervisor.once("close", () => {
    closed = true;
  });
  async function waitFor(check: () => boolean | Promise<boolean>, timeout: number, stage: string) {
    const deadline = Date.now() + timeout;
    while (!(await check())) {
      if (closed || Date.now() >= deadline) {
        const log = await readFile(path.join(paseoHome, "daemon.log"), "utf8").catch(() => "");
        throw new Error(
          `Supervisor ${supervisor.pid} failed during ${stage} (exit ${supervisor.exitCode}, signal ${supervisor.signalCode}).\n${output.slice(-10000)}\ndaemon.log:\n${log.slice(-10000)}`,
        );
      }
      await delay(100);
    }
  }

  try {
    if (crashAtRuntime) {
      let listen = "";
      await waitFor(
        async () => {
          const instance = await readDaemonInstance(paseoHome);
          if (!instance?.listen || instance.pid !== supervisor.pid) return false;
          if (!/^127\.0\.0\.1:[1-9]\d*$/.test(instance.listen)) {
            throw new Error(`Unexpected test daemon address: ${instance.listen}`);
          }
          listen = instance.listen;
          return true;
        },
        STARTUP_MS,
        `startup (${OTTO_DAEMON_PID_FILENAME})`,
      );

      const client = new DaemonClient({
        url: `ws://${listen}/ws`,
        appVersion: "0.20.4",
        connectTimeoutMs: 5_000,
        reconnect: { enabled: false },
      });
      try {
        await client.connect();
        await client.invokePluginRpc(id, "crash", {});
      } finally {
        await client.close().catch(() => undefined);
      }
    }

    await waitFor(
      () => closed,
      crashAtRuntime ? EXIT_MS : STARTUP_MS,
      crashAtRuntime ? "runtime crash" : "boot failure",
    );
    expect(supervisor.exitCode, output.slice(-10000)).toBe(1);
    expect(output).not.toContain("Restarting worker");
    return output;
  } finally {
    if (!closed && supervisor.connected) supervisor.disconnect();
    await waitFor(() => closed, EXIT_MS, "test cleanup");
    await removeTempDir(root);
  }
}

test(
  "supervised daemon exits non-zero without boot-looping when a required plugin crashes at runtime",
  async () => {
    await exerciseRequiredPlugin("guard", HEALTHY_RPC_PLUGIN, true);
  },
  SUPERVISED_TEST_MS,
);

test(
  "supervised daemon refuses startup without boot-looping when a required plugin fails to load",
  async () => {
    const output = await exerciseRequiredPlugin(
      "broken-guard",
      `export default function contribute() { throw new Error("required boot error"); }`,
      false,
    );
    expect(output).toContain("broken-guard");
    expect(output).toContain("otto plugin unrequire broken-guard --offline");
  },
  SUPERVISED_TEST_MS,
);

test("schedules do not dispatch before required plugins finish starting", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "paseo-req-schedule-order-"));
  const paseoHomeRoot = path.join(root, "daemon-root");
  const paseoHome = path.join(paseoHomeRoot, ".paseo");
  const schedulesDir = path.join(paseoHome, "schedules");
  const markerPath = path.join(root, "events.jsonl");
  await mkdir(schedulesDir, { recursive: true });

  // Schedule due shortly after bootstrap starts, while the required plugin is still loading.
  const nowIso = new Date().toISOString();
  const soonIso = new Date(Date.now() + 600).toISOString();
  await writeFile(
    path.join(schedulesDir, "sch_boot_order.json"),
    JSON.stringify({
      id: "sch_boot_order",
      name: "Boot order check",
      prompt: "run after plugins",
      cadence: { type: "every", everyMs: 1_500 },
      target: {
        type: "new-agent",
        config: { provider: "claude", cwd: root },
      },
      status: "active",
      createdAt: nowIso,
      updatedAt: nowIso,
      nextRunAt: soonIso,
      lastRunAt: null,
      pausedAt: null,
      expiresAt: null,
      maxRuns: 1,
      runs: [],
    }),
  );

  // Slow plugin that delays module initialization and logs ready + agent.create.before.
  const pluginDir = await writePlugin(
    root,
    "slow-guard",
    `
import { appendFileSync } from "node:fs";
const deadline = Date.now() + 1_000;
while (Date.now() < deadline) {}
export default function contribute(server) {
  appendFileSync(${JSON.stringify(markerPath)}, JSON.stringify({ event: "plugin_ready" }) + "\\n");
  server.addHook("agent.create.before", async () => {
    appendFileSync(${JSON.stringify(markerPath)}, JSON.stringify({ event: "hook_agent_create" }) + "\\n");
    throw new Error("test guard intercepted schedule launch");
  });
  return () => {};
}
`,
  );

  const daemon = await createTestPaseoDaemon({
    daemonVersion: "0.20.4",
    paseoHomeRoot,
    pluginsEnabled: true,
    plugins: {
      "slow-guard": { source: "directory", path: pluginDir, enabled: true, required: true },
    },
  });
  try {
    await expect
      .poll(
        async () => {
          const content = await readFile(markerPath, "utf8").catch(() => "");
          return content
            .trim()
            .split("\n")
            .filter(Boolean)
            .map((line) => JSON.parse(line) as { event: string });
        },
        { timeout: 15_000, interval: 100 },
      )
      .toContainEqual({ event: "hook_agent_create" });
    const lines = (await readFile(markerPath, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string });
    expect(lines[0]).toEqual({ event: "plugin_ready" });
    expect(lines).toContainEqual({ event: "hook_agent_create" });
  } finally {
    await daemon.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
