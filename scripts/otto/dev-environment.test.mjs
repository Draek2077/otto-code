import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

function runLane(overrides = {}, powershell = false) {
  const directory = mkdtempSync(path.join(tmpdir(), "otto-dev-lane-"));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(PASEO|OTTO)_/.test(key)),
  );
  env.OTTO_DEV_ROOT = directory;
  env.USERPROFILE = directory;
  env.HOME = directory;
  Object.assign(env, overrides);
  try {
    const bash =
      process.platform === "win32"
        ? path.join(process.env.ProgramFiles, "Git/bin/bash.exe")
        : "bash";
    const command = powershell ? "powershell" : bash;
    const args = powershell
      ? [
          "-NoProfile",
          "-Command",
          ". ./scripts/dev-home.ps1; Initialize-OttoDevEnvironment | ConvertTo-Json -Compress",
        ]
      : [
          "-c",
          "source scripts/dev-home.sh; configure_dev_command_env; node -e 'console.log(JSON.stringify({Home:process.env.PASEO_HOME,Listen:process.env.PASEO_LISTEN,OttoHome:process.env.OTTO_HOME,OttoListen:process.env.OTTO_LISTEN,Port:process.env.OTTO_DEV_DAEMON_PORT}))'",
        ];
    const output = execFileSync(command, args, { env, encoding: "utf8" });
    const result = JSON.parse(output.slice(output.lastIndexOf("\n{") + 1).trim());
    const config = JSON.parse(readFileSync(path.join(result.Home, "config.json"), "utf8"));
    return { result, config, directory };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("the shell dev lane seeds Otto's checkout home on 6788", () => {
  const { result, config, directory } = runLane();
  assert.equal(result.Listen, "127.0.0.1:6788");
  assert.equal(path.resolve(result.Home), path.join(directory, "packages/desktop/.dev/otto-home"));
  assert.equal(config.daemon.listen, result.Listen);
  assert.deepEqual(config.daemon.cors.allowedOrigins, ["*"]);
});

test("the Windows dev lane uses the same defaults", { skip: process.platform !== "win32" }, () => {
  const { result, config, directory } = runLane({}, true);
  assert.equal(result.Listen, "127.0.0.1:6788");
  assert.equal(path.resolve(result.Home), path.join(directory, "packages/desktop/.dev/otto-home"));
  assert.equal(config.daemon.listen, result.Listen);
});

test("explicit Otto homes are honored without rewriting their config", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "otto-explicit-home-"));
  const configFile = path.join(directory, "config.json");
  const original = '{"version":1,"daemon":{"listen":"127.0.0.1:6999"}}\n';
  writeFileSync(configFile, original);
  try {
    const { result } = runLane({ OTTO_HOME: directory, OTTO_LISTEN: "127.0.0.1:6999" });
    assert.equal(path.resolve(result.Home), directory);
    assert.equal(result.Listen, "127.0.0.1:6999");
    assert.equal(readFileSync(configFile, "utf8"), original);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("explicit Paseo variables win over Otto aliases, including a custom listener", () => {
  const { result, directory } = runLane({
    OTTO_LISTEN: "127.0.0.1:6790",
    PASEO_LISTEN: "127.0.0.1:6791",
  });
  assert.equal(result.Listen, "127.0.0.1:6791");
  assert.equal(result.OttoListen, result.Listen);
  assert.equal(result.Port, "6791");
  assert.equal(
    path.resolve(result.OttoHome),
    path.join(directory, "packages/desktop/.dev/otto-home"),
  );
});

test("a service allocation overrides the default port", () => {
  const { result } = runLane({ OTTO_SERVICE_DAEMON_PORT: "6832" });
  assert.equal(result.Listen, "0.0.0.0:6832");
});

test("an explicit seed imports inert metadata and never schedules copied work", () => {
  const seed = mkdtempSync(path.join(tmpdir(), "otto-dev-seed-"));
  try {
    const original =
      "\uFEFF" +
      JSON.stringify({
        version: 1,
        agents: { resumeOnStartup: true },
        daemon: { custom: "preserved" },
      });
    writeFileSync(path.join(seed, "config.json"), original);
    for (const powershell of process.platform === "win32" ? [false, true] : [false]) {
      const { config } = runLane({ OTTO_DEV_SEED_HOME: seed }, powershell);
      assert.equal(config.agents.resumeOnStartup, false);
      assert.equal(config.daemon.custom, "preserved");
    }
    assert.equal(readFileSync(path.join(seed, "config.json"), "utf8"), original);
  } finally {
    rmSync(seed, { recursive: true, force: true });
  }
});

test("managed seeding rejects aliases to installed homes and missing descendants", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "otto-guard-"));
  try {
    const fixture = path.join(directory, ".otto");
    const alias = path.join(directory, "alias");
    mkdirSync(fixture);
    symlinkSync(fixture, alias, process.platform === "win32" ? "junction" : "dir");
    const original = '{"version":1,"daemon":{"listen":"127.0.0.1:6868"}}';
    writeFileSync(path.join(fixture, "config.json"), original);
    const env = { ...process.env, HOME: directory, USERPROFILE: directory };
    for (const target of [alias, path.join(alias, "child"), directory]) {
      assert.throws(
        () =>
          execFileSync(
            process.execPath,
            [
              "scripts/otto/seed-dev-config.mjs",
              path.join(target, "config.json"),
              "127.0.0.1:6788",
            ],
            { env, stdio: "pipe" },
          ),
        /installed home/,
      );
    }
    assert.equal(readFileSync(path.join(fixture, "config.json"), "utf8"), original);
    assert.equal(existsSync(path.join(fixture, "child")), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("worktree setup uses the source checkout and preserves an existing local server env", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "otto-dev-workspace-"));
  const source = path.join(directory, "source");
  const target = path.join(directory, "target");
  const dev = "packages/desktop/.dev/otto-home";
  try {
    for (const root of [source, target])
      mkdirSync(path.join(root, "packages/server"), { recursive: true });
    mkdirSync(path.join(source, dev), { recursive: true });
    writeFileSync(
      path.join(source, dev, "config.json"),
      '{"version":1,"agents":{"resumeOnStartup":true}}',
    );
    writeFileSync(path.join(source, "packages/server/.env"), "SOURCE=1");
    writeFileSync(path.join(target, "packages/server/.env"), "LOCAL=1");
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^(PASEO|OTTO)_/.test(key)),
    );
    execFileSync(process.execPath, ["scripts/seed-worktree-dev-state.mjs"], {
      env: { ...env, OTTO_SOURCE_CHECKOUT_PATH: source, OTTO_WORKTREE_PATH: target },
    });
    assert.equal(readFileSync(path.join(target, "packages/server/.env"), "utf8"), "LOCAL=1");
    assert.equal(
      JSON.parse(readFileSync(path.join(target, dev, "config.json"), "utf8")).agents
        .resumeOnStartup,
      false,
    );
    assert.equal(existsSync(path.join(target, ".dev/paseo-home")), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
