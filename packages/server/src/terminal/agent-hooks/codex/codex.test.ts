// OTTO(identity): hooks invoke the installed Otto CLI.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  agentHooksAreInstalled,
  buildAgentHookWindowsCommand,
  installAgentHooks,
  uninstallAgentHooks,
} from "../agent-hook-installer.js";
import { codexAgentHookProvider } from "./codex.js";

const temporaryDirs: string[] = [];

afterEach(() => {
  while (temporaryDirs.length > 0) {
    const dir = temporaryDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

interface TestCodexHooksFile {
  hooks?: Record<string, unknown>;
}

interface TestCodexCommandHook {
  command?: string;
  commandWindows?: string;
}

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

function readHooksFile(configDir: string): TestCodexHooksFile {
  return JSON.parse(readFileSync(join(configDir, "hooks.json"), "utf8")) as TestCodexHooksFile;
}

function commandHooks(config: TestCodexHooksFile, event: string): TestCodexCommandHook[] {
  const entries = config.hooks?.[event];
  if (!Array.isArray(entries)) {
    return [];
  }
  return entries.flatMap((entry) => {
    if (!isRecord(entry) || !Array.isArray(entry.hooks)) {
      return [];
    }
    return entry.hooks.filter(isRecord).map((hook) => ({
      command: typeof hook.command === "string" ? hook.command : undefined,
      commandWindows: typeof hook.commandWindows === "string" ? hook.commandWindows : undefined,
    }));
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

describe("Codex terminal agent hooks", () => {
  it("installs POSIX and Windows hook commands idempotently", () => {
    const configDir = createTempDir("paseo-codex-config-");

    installAgentHooks(codexAgentHookProvider, { configDir });
    const secondInstall = installAgentHooks(codexAgentHookProvider, { configDir });

    const config = readHooksFile(configDir);
    for (const event of codexAgentHookProvider.events) {
      expect(commandHooks(config, event.event)).toEqual([
        {
          command: `if [ -n "$PASEO_TERMINAL_ID" ]; then "\${PASEO_HOOK_CLI:-otto}" hooks codex ${event.event} || true; fi`,
          commandWindows: `cmd.exe /d /v:on /c if defined PASEO_TERMINAL_ID if defined PASEO_HOOK_CLI if exist !PASEO_HOOK_CLI! !PASEO_HOOK_CLI! hooks codex ${event.event} ; exit 0`,
        },
      ]);
    }
    expect(secondInstall.changed).toBe(false);
    expect(agentHooksAreInstalled(codexAgentHookProvider, { configDir })).toBe(true);
  });

  it("preserves unrelated user hooks", () => {
    const configDir = createTempDir("paseo-codex-config-preserve-");
    writeFileSync(
      join(configDir, "hooks.json"),
      `${JSON.stringify(
        {
          hooks: {
            Stop: [
              {
                matcher: "",
                hooks: [{ type: "command", command: "say codex done", timeout: 5 }],
              },
            ],
          },
        },
        null,
        2,
      )}\n`,
    );

    installAgentHooks(codexAgentHookProvider, { configDir });

    const stopCommands = commandHooks(readHooksFile(configDir), "Stop").map((hook) => hook.command);
    expect(stopCommands).toEqual([
      "say codex done",
      'if [ -n "$PASEO_TERMINAL_ID" ]; then "${PASEO_HOOK_CLI:-otto}" hooks codex Stop || true; fi',
    ]);
  });

  it("uninstalls only marker-matched hooks", () => {
    const configDir = createTempDir("paseo-codex-config-uninstall-");
    installAgentHooks(codexAgentHookProvider, { configDir });
    const config = readHooksFile(configDir);
    config.hooks = {
      ...config.hooks,
      Stop: [
        ...(Array.isArray(config.hooks?.Stop) ? config.hooks.Stop : []),
        {
          matcher: "",
          hooks: [{ type: "command", command: "say still-here", timeout: 5 }],
        },
      ],
    };
    writeFileSync(join(configDir, "hooks.json"), `${JSON.stringify(config, null, 2)}\n`);

    uninstallAgentHooks(codexAgentHookProvider, { configDir });

    expect(commandHooks(readHooksFile(configDir), "Stop").map((hook) => hook.command)).toEqual([
      "say still-here",
    ]);
    expect(agentHooksAreInstalled(codexAgentHookProvider, { configDir })).toBe(false);
  });

  // OTTO(windows-hook-shell): string equality cannot catch a command the hook shell cannot parse.
  describe.skipIf(process.platform !== "win32")("Windows hook command", () => {
    const shells = [
      ["powershell", ["-NoProfile", "-Command"]],
      ["cmd", ["/C"]],
    ] as const;

    function runHook(shell: string, args: readonly string[], hookEnv: Record<string, string>) {
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("PASEO_")),
      );
      const command = buildAgentHookWindowsCommand(codexAgentHookProvider, { event: "Stop" });
      return spawnSync(shell, [...args, command], {
        env: { ...env, ...hookEnv },
        encoding: "utf8",
        input: "{}",
      });
    }

    it.each(shells)("skips without failing in %s when hook env is missing", (shell, args) => {
      const environments: Record<string, string>[] = [
        {},
        { PASEO_TERMINAL_ID: "terminal" },
        { PASEO_TERMINAL_ID: "terminal", PASEO_HOOK_CLI: "C:\\missing dir\\otto.cmd" },
      ];
      for (const env of environments) {
        const result = runHook(shell, args, env);
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
      }
    });

    it.each(shells)("runs a CLI whose path contains spaces in %s", (shell, args) => {
      const binDir = join(createTempDir("paseo-codex-hook-"), "bin dir");
      mkdirSync(binDir);
      const cli = join(binDir, "otto.cmd");
      writeFileSync(cli, '@echo off\r\necho %1 %2 %3> "%~dp0called.txt"\r\n');

      const result = runHook(shell, args, { PASEO_TERMINAL_ID: "terminal", PASEO_HOOK_CLI: cli });

      expect(result.status).toBe(0);
      expect(existsSync(join(binDir, "called.txt"))).toBe(true);
      expect(readFileSync(join(binDir, "called.txt"), "utf8").trim()).toBe("hooks codex Stop");
    });
  });

  it.each([
    ["UserPromptSubmit", "running"],
    ["PreToolUse", "running"],
    ["PostToolUse", "running"],
    ["PermissionRequest", "needs-input"],
    ["Stop", "idle"],
  ] as const)("maps %s to %s", async (event, state) => {
    await expect(
      codexAgentHookProvider.resolveActivity({
        event,
        input: { read: async () => null },
      }),
    ).resolves.toBe(state);
  });
});
