import { createTempDir, removeTempDir } from "../../../test-utils/temp-dir.js";
import { mkdir, realpath, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test, vi } from "vitest";
import {
  readContextAgents,
  readContextReport,
  readContextPreview,
  changeContextEdge,
} from "@getpaseo/plugin/otto/context-management";
import { InstructionSource } from "@getpaseo/plugin/server/otto-openai";
import { ContextManagementService } from "./host.js";
import type { ContextAgent } from "./agents.js";
import { contextUsageHost } from "./usage.js";
import { claudeContextUsage } from "./claude-usage.js";
import { readChatContextUsage } from "@getpaseo/plugin/otto/context-usage";
const temporary = fileURLToPath(new URL("../../../../../../.tmp/", import.meta.url));
const fixtures: string[] = [];

test("usage inspection keeps native free, reserved and deferred categories distinct", async () => {
  const detailed = claudeContextUsage({
    totalTokens: 400,
    maxTokens: 1000,
    categories: [
      { name: "System prompt", tokens: 100 },
      { name: "Messages", tokens: 300 },
      { name: "Free space", tokens: 500 },
      { name: "Autocompact buffer", tokens: 100 },
      { name: "Deferred MCP tools", tokens: 2000, isDeferred: true },
    ],
  });
  expect(detailed.breakdown?.categories.map((row) => row.kind)).toEqual([
    "used",
    "used",
    "free",
    "buffer",
    "deferred",
  ]);
  const host = contextUsageHost({
    hostId: "host",
    agents: {
      getAgent: () => ({
        provider: "claude",
        session: { id: "native", ottoReadContextUsage: async () => detailed },
        lastUsage: {
          inputTokens: 100,
          cachedInputTokens: 50,
          cacheCreationInputTokens: 20,
          outputTokens: 30,
          contextWindowUsedTokens: 999,
        },
      }),
    },
    providerOwner: () => {
      throw Error("Native usage must stay on the existing query");
    },
    invoke: async () => {
      throw Error("Unexpected plugin call");
    },
  });
  const result = readChatContextUsage.output.parse(
    await host(readChatContextUsage.name, { hostId: "host", agentId: "chat" }),
  );
  expect(result).toMatchObject({
    ok: true,
    value: {
      usedTokens: 400,
      maxTokens: 1000,
      statistics: { cachedInputTokens: 50, cacheCreationInputTokens: 20 },
    },
  });
});

test("usage reads use the registered alias and active connection identity, never the persistence handle", async () => {
  const calls: unknown[] = [];
  const host = contextUsageHost({
    hostId: "host",
    agents: {
      getAgent: () => ({
        provider: "custom-alias",
        session: { id: "plugin:durable-handle", ottoContextSessionId: "active-connection" },
      }),
    },
    providerOwner: (id, method) => {
      calls.push([id, method]);
      return "owning-plugin";
    },
    invoke: async (...args) => {
      calls.push(args);
      return { ok: true, value: { capturedAt: "now", usedTokens: 0, totalSource: "estimated" } };
    },
  });
  expect(await host(readChatContextUsage.name, { hostId: "host", agentId: "chat" })).toEqual({
    ok: true,
    value: { capturedAt: "now", usedTokens: 0, totalSource: "estimated", statistics: {} },
  });
  expect(calls).toEqual([
    ["custom-alias", "context.provider.usage.request"],
    [
      "owning-plugin",
      "context.provider.usage.request",
      { providerId: "custom-alias", sessionId: "active-connection" },
    ],
  ]);
});

test("opaque and closed sessions retain totals without inventing categories or exposing invalid counts", async () => {
  const host = contextUsageHost({
    hostId: "host",
    agents: {
      getAgent: () => ({
        provider: "codex",
        session: null,
        lastUsage: {
          inputTokens: 40,
          cachedInputTokens: 20,
          outputTokens: 10,
          reasoningOutputTokens: 5,
          contextWindowUsedTokens: 50,
          contextWindowMaxTokens: 200,
          cacheCreationInputTokens: -1,
        },
      }),
    },
    providerOwner: () => {
      throw Error("Closed sessions cannot be inspected");
    },
    invoke: async () => {
      throw Error("Unexpected launch");
    },
  });
  expect(
    readChatContextUsage.output.parse(
      await host(readChatContextUsage.name, { hostId: "host", agentId: "chat" }),
    ),
  ).toMatchObject({
    ok: true,
    value: {
      usedTokens: 50,
      maxTokens: 200,
      statistics: {
        inputTokens: 40,
        cachedInputTokens: 20,
        outputTokens: 10,
        reasoningOutputTokens: 5,
      },
    },
  });
  expect(
    await host(readChatContextUsage.name, { hostId: "other-host", agentId: "chat" }),
  ).toMatchObject({ ok: false });
  expect(host("unrelated", {})).toBeUndefined();
});

test("failed native usage reads expose a sanitized retryable error", async () => {
  const host = contextUsageHost({
    hostId: "host",
    agents: {
      getAgent: () => ({
        provider: "claude",
        session: {
          id: "live",
          ottoReadContextUsage: async () => {
            throw Error("private provider details");
          },
        },
      }),
    },
    providerOwner: () => undefined,
    invoke: async () => null,
  });
  expect(await host(readChatContextUsage.name, { hostId: "host", agentId: "chat" })).toEqual({
    ok: false,
    error: {
      code: "unavailable",
      message: "Unable to read context details from this chat's host. Try again.",
    },
  });
});
async function fixture() {
  await mkdir(temporary, { recursive: true });
  const directory = await createTempDir(path.join(temporary, "context-host-"), {
    cleanup: "manual",
  });
  fixtures.push(directory);
  const home = path.join(directory, "home"),
    root = path.join(directory, "project");
  await mkdir(home);
  await mkdir(root);
  await writeFile(path.join(root, ".git"), "fixture");
  await writeFile(path.join(root, "AGENTS.md"), "ROOT\n@rules.md\n[Available](optional.md)");
  await writeFile(path.join(root, "rules.md"), "IMPORTED");
  await writeFile(path.join(root, "optional.md"), "ON_DEMAND_ONLY");
  const physical = await realpath(root);
  const agents: ContextAgent[] = [];
  const invoke = vi.fn<(_plugin: string, _method: string, _input: unknown) => Promise<unknown>>();
  const owner = vi.fn<(_provider: string) => string | undefined>(() => undefined);
  const host = new ContextManagementService({
    hostId: "host",
    home,
    workspaces: {
      get: async (id) =>
        id === "workspace" ? { workspaceId: id, cwd: physical, archivedAt: null } : null,
    },
    agents: { list: () => agents, get: (id) => agents.find((agent) => agent.id === id) ?? null },
    providerOwner: owner,
    invoke,
  });
  return {
    host,
    root: physical,
    home,
    agents,
    invoke,
    owner,
    selection: { hostId: "host", workspaceId: "workspace", agentId: null, windowTokens: 16384 },
  };
}
afterEach(async () => {
  for (const directory of fixtures.splice(0)) {
    if (!directory.startsWith(temporary)) throw new Error("Fixture boundary");
    await removeTempDir(directory);
  }
});

test("prospective report and source preview share the runtime resolver and disclose unknown inputs", async () => {
  const f = await fixture();
  const result = readContextReport.output.parse(
    await f.host.invoke(readContextReport.name, f.selection),
  );
  expect(result.ok).toBe(true);
  if (!result.ok) throw Error("Report failed");
  expect(result.value.categories).toHaveLength(6);
  expect(result.value.categories.find((row) => row.category === "skills_roster")).toMatchObject({
    visibility: "not_visible",
    estimatedTokens: null,
  });
  expect(result.value.preparedRequest).toBeNull();
  expect(f.invoke).not.toHaveBeenCalled();
  const source = await InstructionSource.create({ cwd: f.root, home: f.home });
  const preview = readContextPreview.output.parse(
    await f.host.invoke(readContextPreview.name, {
      ...f.selection,
      revision: result.value.revision,
      category: "context_files",
      nodeId: null,
    }),
  );
  expect(preview.ok).toBe(true);
  if (!preview.ok) throw Error("Preview failed");
  expect(preview.value.text).toBe((await source.inspect()).text);
  expect(preview.value.text).not.toContain("ON_DEMAND_ONLY");
});
test("live named provider inspection uses the registered owner, not a provider-id guess", async () => {
  const f = await fixture();
  f.agents.push({
    id: "chat",
    provider: "preserved-local-model",
    workspaceId: "workspace",
    title: "Work",
    sessionId: "provider-session",
    internal: false,
  });
  f.owner.mockReturnValue("provider-with-context-inspection");
  const source = await InstructionSource.create({ cwd: f.root, home: f.home });
  const inspected = await source.inspect();
  const system = "DAEMON_CATALOG\n\n" + inspected.text;
  f.invoke.mockResolvedValue({
    ok: true,
    value: {
      capturedAt: "2026-10-25T12:00:00Z",
      phase: "completed",
      system,
      instructionText: inspected.text,
      tools: '[{"name":"fixture"}]',
      blocks: inspected.blocks,
    },
  });
  const result = readContextReport.output.parse(
    await f.host.invoke(readContextReport.name, { ...f.selection, agentId: "chat" }),
  );
  if (!result.ok) throw Error(result.error.message);
  expect(f.invoke).toHaveBeenCalledWith(
    "provider-with-context-inspection",
    "context.provider.inspect.request",
    {
      providerId: "preserved-local-model",
      sessionId: "provider-session",
    },
  );
  expect(result.value.preparedRequest?.phase).toBe("completed");
  expect(result.value.fixedTokens).toBe(
    result.value.categories.reduce((sum, row) => sum + (row.estimatedTokens ?? 0), 0),
  );
  const preview = readContextPreview.output.parse(
    await f.host.invoke(readContextPreview.name, {
      ...f.selection,
      agentId: "chat",
      revision: result.value.revision,
      category: "system_prompt",
      nodeId: null,
    }),
  );
  if (!preview.ok) throw Error(preview.error.message);
  expect(preview.value.text).toBe("DAEMON_CATALOG\n\n");
  expect(
    result.value.categories.find((row) => row.category === "otto_injected")?.estimatedTokens,
  ).toBeNull();
});
test("opaque providers stay visible as unknown and are never launched or measured as zero", async () => {
  const f = await fixture();
  f.agents.push({
    id: "chat",
    provider: "opaque-cli",
    workspaceId: "workspace",
    title: "Native",
    sessionId: "native",
    internal: false,
  });
  const result = readContextReport.output.parse(
    await f.host.invoke(readContextReport.name, { ...f.selection, agentId: "chat" }),
  );
  if (!result.ok) throw Error(result.error.message);
  expect(
    result.value.categories.every(
      (row) => row.visibility === "not_visible" && row.estimatedTokens === null,
    ),
  ).toBe(true);
  expect(f.invoke).not.toHaveBeenCalled();
});
test("wrong-host, missing and foreign-chat requests never reach provider inspection", async () => {
  const f = await fixture();
  f.agents.push({
    id: "foreign",
    provider: "openai-compatible",
    workspaceId: "another",
    title: null,
    sessionId: "provider",
    internal: false,
  });
  for (const selection of [
    { ...f.selection, hostId: "other" },
    { ...f.selection, workspaceId: "missing" },
    { ...f.selection, agentId: "foreign" },
  ])
    expect(await f.host.invoke(readContextReport.name, selection)).toMatchObject({ ok: false });
  expect(f.invoke).not.toHaveBeenCalled();
});
test("agent picker exposes only non-internal chats in the selected workspace", async () => {
  const f = await fixture();
  const base = { provider: "native", title: "Work", sessionId: null, internal: false };
  f.agents.push(
    { ...base, id: "own", workspaceId: "workspace" },
    { ...base, id: "foreign", workspaceId: "other" },
    { ...base, id: "internal", workspaceId: "workspace", internal: true },
  );
  expect(await f.host.invoke(readContextAgents.name, f.selection)).toMatchObject({
    ok: false,
    error: { code: "invalid" },
  });
  expect(
    await f.host.invoke(readContextAgents.name, { hostId: "host", workspaceId: "workspace" }),
  ).toEqual({ ok: true, value: [{ id: "own", label: "Work", provider: "native" }] });
});
test("reviewed load-mode mutation changes the real next request without copying linked bodies", async () => {
  const f = await fixture();
  const report = readContextReport.output.parse(
    await f.host.invoke(readContextReport.name, f.selection),
  );
  if (!report.ok) throw Error(report.error.message);
  const edge = report.value.edges.find((value) => value.kind === "import")!;
  expect(
    await f.host.invoke(changeContextEdge.name, {
      ...f.selection,
      revision: report.value.revision,
      edgeId: edge.id,
      mode: "reference",
    }),
  ).toEqual({ ok: true, value: { changed: true } });
  const source = await InstructionSource.create({ cwd: f.root, home: f.home });
  expect(await source.forRequest()).not.toContain("IMPORTED");
  expect(await readFile(path.join(f.root, "rules.md"), "utf8")).toBe("IMPORTED");
  expect(
    await f.host.invoke(changeContextEdge.name, {
      ...f.selection,
      revision: report.value.revision,
      edgeId: edge.id,
      mode: "reference",
    }),
  ).toMatchObject({ ok: false, error: { code: "conflict" } });
});
test("external source changes invalidate preview and refuse stale writes", async () => {
  const f = await fixture();
  const report = readContextReport.output.parse(
    await f.host.invoke(readContextReport.name, f.selection),
  );
  if (!report.ok) throw Error(report.error.message);
  await writeFile(path.join(f.root, "rules.md"), "PEER_CHANGE");
  expect(
    await f.host.invoke(readContextPreview.name, {
      ...f.selection,
      revision: report.value.revision,
      category: "context_files",
      nodeId: null,
    }),
  ).toMatchObject({ ok: false, error: { code: "conflict" } });
});

test("external referenced-body changes invalidate on-demand previews without adding fixed weight", async () => {
  const f = await fixture();
  const before = readContextReport.output.parse(
    await f.host.invoke(readContextReport.name, f.selection),
  );
  if (!before.ok) throw Error(before.error.message);
  await writeFile(path.join(f.root, "optional.md"), "UPDATED_REFERENCE_BODY");
  const after = readContextReport.output.parse(
    await f.host.invoke(readContextReport.name, f.selection),
  );
  if (!after.ok) throw Error(after.error.message);
  expect(after.value.revision).not.toBe(before.value.revision);
  expect(after.value.fixedTokens).toBe(before.value.fixedTokens);
  const node = after.value.nodes.find((value) => value.label === "optional.md")!;
  const preview = readContextPreview.output.parse(
    await f.host.invoke(readContextPreview.name, {
      ...f.selection,
      revision: after.value.revision,
      nodeId: node.id,
      category: null,
    }),
  );
  if (!preview.ok) throw Error(preview.error.message);
  expect(preview.value.text).toBe("UPDATED_REFERENCE_BODY");
});
