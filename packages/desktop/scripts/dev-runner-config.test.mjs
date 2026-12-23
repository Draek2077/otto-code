import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import {
  createElectronSpawnOptions,
  registerDevRunnerShutdownSignals,
  resolveChildKillTarget,
} from "./dev-runner-config.mjs";

describe("desktop dev process ownership", () => {
  test("makes the signal-handling runner the workspace terminal process", () => {
    const paseoConfig = JSON.parse(
      readFileSync(new URL("../../../paseo.json", import.meta.url), "utf8"),
    );
    const devScript = readFileSync(new URL("./dev.sh", import.meta.url), "utf8");

    expect(paseoConfig.scripts.desktop.command).toContain("exec ./packages/desktop/scripts/dev.sh");
    // OTTO(dev-runtime): both builds must finish before the runner takes ownership.
    const commands = devScript.split(/\r?\n/).map((line) => line.replace(/^npm --silent /, "npm "));
    const runtime = commands.indexOf('npm --prefix "$ROOT_DIR" run build:dev-runtime');
    const main = commands.indexOf('npm --prefix "$DESKTOP_DIR" run build:main');
    const runner = commands.indexOf('exec node "$SCRIPT_DIR/dev-runner.mjs"');
    expect(runtime).toBeGreaterThanOrEqual(0);
    expect(main).toBeGreaterThan(runtime);
    expect(runner).toBeGreaterThan(main);
  });

  test("keeps Electron in the runner process group", () => {
    const options = createElectronSpawnOptions({
      env: { PATH: "/usr/bin" },
      colorEnv: { FORCE_COLOR: "1" },
      expoDevUrl: "http://localhost:8082",
    });

    expect(options).toMatchObject({
      detached: false,
      env: {
        PATH: "/usr/bin",
        FORCE_COLOR: "1",
        EXPO_DEV_URL: "http://localhost:8082",
      },
    });
  });

  test("targets the whole process group for detached child trees", () => {
    expect(resolveChildKillTarget(42, true)).toBe(-42);
    expect(resolveChildKillTarget(42, false)).toBe(42);
  });

  test("stops children when the owning terminal hangs up", () => {
    const listeners = new Map();
    const receivedSignals = [];

    registerDevRunnerShutdownSignals({
      signalSource: {
        on(signal, listener) {
          listeners.set(signal, listener);
        },
      },
      stop(signal) {
        receivedSignals.push(signal);
      },
    });

    expect(Array.from(listeners.keys())).toEqual(["SIGHUP", "SIGINT", "SIGTERM"]);
    listeners.get("SIGHUP")();
    expect(receivedSignals).toEqual(["SIGTERM"]);
  });
});
