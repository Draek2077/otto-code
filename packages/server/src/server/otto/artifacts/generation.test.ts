import { expect, test, vi } from "vitest";
import { createArtifact, ArtifactCommand } from "@getpaseo/plugin/otto/artifacts";
import type { StructuredGenerationProvider } from "../../agent/agent-response-loop.js";
import { roleResolver } from "../agent-profiles/role-selection.js";
import type { AgentClient, AgentSession, AgentStreamEvent } from "../../agent/agent-sdk-types.js";
import { createArtifactGeneration } from "./generation.js";
import { createArtifactDataGeneration } from "./data-generation.js";
import { cleanupArtifactOperation } from "./files.js";
const html = "<html><head><title>Report</title></head><body>Report</body></html>";
const capabilities = {
  supportsStreaming: true,
  supportsSessionPersistence: false,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: false,
  supportsToolInvocations: false,
};
function fixture() {
  let listener: ((event: AgentStreamEvent) => void) | undefined;
  const close = vi.fn(async () => {}),
    interrupt = vi.fn(async () => {}),
    permission = vi.fn(async () => {});
  const run = vi.fn<AgentSession["run"]>(async () => ({
    sessionId: "fixture",
    finalText: JSON.stringify({ html }),
    timeline: [],
  }));
  const session: AgentSession = {
    provider: "fixture",
    id: "fixture",
    capabilities,
    run,
    startTurn: async () => {
      throw new Error("No background turn");
    },
    subscribe: (callback) => {
      listener = callback;
      return () => {
        listener = undefined;
      };
    },
    async *streamHistory() {},
    getRuntimeInfo: async () => ({ provider: "fixture", sessionId: "fixture" }),
    getAvailableModes: async () => [],
    getCurrentMode: async () => null,
    setMode: async () => {},
    getPendingPermissions: () => [],
    respondToPermission: permission,
    describePersistence: () => null,
    interrupt,
    close,
  };
  const createSession = vi.fn<AgentClient["createSession"]>(async () => session);
  const client: AgentClient = {
    provider: "fixture",
    capabilities,
    createSession,
    resumeSession: async () => {
      throw new Error("Never resume a user chat");
    },
    fetchCatalog: async () => ({ models: [], modes: [] }),
    isAvailable: async () => true,
  };
  const resolveCreateConfig = vi.fn(async () => ({
    modeId: "unattended",
    providerOptions: undefined,
  }));
  const listModels = vi.fn(async () => [
    {
      provider: "fixture",
      id: "chosen",
      label: "Chosen",
      thinkingOptions: [{ id: "custom-deep", label: "Deep reasoning" }],
    },
    { provider: "fixture", id: "plain", label: "Plain" },
  ]);
  const candidates = vi.fn(
    async (): Promise<StructuredGenerationProvider[]> => [
      { provider: "fixture", model: "configured" },
    ],
  );
  const ports = {
    resolveRole: roleResolver(
      () => ({
        agentProfiles: [
          {
            id: "art",
            name: "Artist",
            roles: ["artificer"],
            provider: "fixture",
            model: "chosen",
            thinkingOptionId: "custom-deep",
          },
          {
            id: "automatic",
            name: "Default artist",
            roles: ["artificer"],
            provider: "fixture",
            model: "chosen",
          },
        ],
      }),
      async () => ({
        provider: "fixture",
        status: "ready",
        enabled: true,
        models: await listModels(),
      }),
    ),
    providers: {
      getAgentManagerProviderState: () => ({
        clients: { fixture: client },
        providerDefinitions: {},
      }),
      resolveCreateConfig,
      listModels,
    },
    candidates,
  };
  const generate = createArtifactGeneration(ports);
  const generateData = createArtifactDataGeneration(ports);
  const controller = new AbortController();
  const request = { cwd: "/fixture", prompt: "Create a report", signal: controller.signal };
  return {
    session,
    generate,
    generateData,
    request,
    controller,
    run,
    createSession,
    close,
    interrupt,
    permission,
    resolveCreateConfig,
    listModels,
    candidates,
    emit: (event: AgentStreamEvent) => listener?.(event),
  };
}
test("selected provider owns a fresh nonpersistent session without a user-chat or Otto tool catalog", async () => {
  const f = fixture();
  const result = await f.generate({
    ...f.request,
    selection: { provider: "fixture", model: "chosen" },
  });
  expect(result).toEqual({ html, provider: "fixture", model: "chosen" });
  expect(f.candidates).not.toHaveBeenCalled();
  expect(f.createSession).toHaveBeenCalledWith(
    expect.objectContaining({
      provider: "fixture",
      model: "chosen",
      internal: true,
      mcpServers: {},
      modeId: "unattended",
    }),
    {},
    { persistSession: false },
  );
  expect(f.resolveCreateConfig).toHaveBeenCalledWith(
    expect.objectContaining({ parent: null, unattended: true }),
  );
  expect(f.close).toHaveBeenCalledTimes(1);
});
test("an abort interrupts and closes the owned session and rejects a late deliverable", async () => {
  const f = fixture();
  let finish!: () => void;
  f.run.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({ sessionId: "fixture", finalText: JSON.stringify({ html }), timeline: [] });
      }),
  );
  const pending = f.generate(f.request);
  await vi.waitFor(() => expect(f.run).toHaveBeenCalledTimes(1));
  f.controller.abort();
  finish();
  await expect(pending).rejects.toThrow();
  expect(f.interrupt).toHaveBeenCalledTimes(1);
  expect(f.close).toHaveBeenCalledTimes(1);
});
test("abort during startup closes the eventual session without starting generation", async () => {
  const f = fixture();
  f.createSession.mockImplementationOnce(async () => {
    f.controller.abort();
    return f.session;
  });
  await expect(f.generate(f.request)).rejects.toThrow();
  expect(f.run).not.toHaveBeenCalled();
  expect(f.close).toHaveBeenCalledTimes(1);
});
test("a pre-aborted request never discovers providers or opens a session", async () => {
  const f = fixture();
  f.controller.abort();
  await expect(f.generate(f.request)).rejects.toThrow();
  expect(f.candidates).not.toHaveBeenCalled();
  expect(f.createSession).not.toHaveBeenCalled();
});

function parseCreation(selection: unknown) {
  return createArtifact.input.parse({
    scope: { hostId: "host", target: { kind: "project", id: "project" } },
    name: "Report",
    description: "Build a report",
    selection,
  }).selection;
}

test("an explicit effort survives creation parsing and reaches only the selected session", async () => {
  const f = fixture();
  const selection = parseCreation({
    provider: "fixture",
    model: "chosen",
    thinkingOptionId: "custom-deep",
  });
  await f.generate({ ...f.request, selection });
  expect(f.createSession.mock.calls[0][0].thinkingOptionId).toBe("custom-deep");
  expect(f.listModels).toHaveBeenCalledWith({
    provider: "fixture",
    cwd: f.request.cwd,
    wait: true,
  });
  expect(f.candidates).not.toHaveBeenCalled();
});

test.each(["chosen", "plain"])(
  "omitted effort on %s leaves the provider default untouched",
  async (model) => {
    const f = fixture();
    await f.generate({ ...f.request, selection: parseCreation({ provider: "fixture", model }) });
    expect(f.createSession.mock.calls[0][0].thinkingOptionId).toBeUndefined();
    expect(f.listModels).not.toHaveBeenCalled();
    expect(f.candidates).not.toHaveBeenCalled();
  },
);

test("host-selected generation retains the configured candidate's effort", async () => {
  const f = fixture();
  f.candidates.mockResolvedValueOnce([
    { provider: "fixture", model: "configured", thinkingOptionId: "low" },
  ]);
  await f.generate(f.request);
  expect(f.createSession.mock.calls[0][0]).toMatchObject({
    model: "configured",
    thinkingOptionId: "low",
  });
  expect(f.listModels).not.toHaveBeenCalled();
});

test.each([
  ["art", "custom-deep"],
  ["automatic", undefined],
] as const)(
  "Artificer %s owns effort even if a request includes a manual value",
  async (profileId, expected) => {
    const f = fixture();
    const selection = parseCreation({
      provider: "fixture",
      model: "chosen",
      profileId,
      thinkingOptionId: "manual",
    });
    await f.generate({ ...f.request, selection });
    expect(f.createSession.mock.calls[0][0].thinkingOptionId).toBe(expected);
    expect(f.candidates).not.toHaveBeenCalled();
  },
);

test.each([
  ["plain", "custom-deep"],
  ["chosen", "removed"],
])(
  "refuses an unsupported effort on %s before opening a provider session",
  async (model, thinkingOptionId) => {
    const f = fixture();
    const selection = parseCreation({ provider: "fixture", model, thinkingOptionId });
    await expect(f.generate({ ...f.request, selection })).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(f.createSession).not.toHaveBeenCalled();
    expect(f.candidates).not.toHaveBeenCalled();
  },
);

test("effort is bounded and limited to the creation contract", () => {
  const selection = { provider: "fixture", model: "chosen", thinkingOptionId: "custom-deep" };
  expect(() => parseCreation({ ...selection, thinkingOptionId: "" })).toThrow();
  expect(() => parseCreation({ ...selection, thinkingOptionId: "x".repeat(257) })).toThrow();
  const command = ArtifactCommand.parse({
    type: "regenerate",
    instruction: "new design",
    userApprovedDesignChange: true,
    selection,
  });
  expect(command).toMatchObject({ selection: { provider: "fixture", model: "chosen" } });
  expect(command).not.toHaveProperty("selection.thinkingOptionId");
});
test("an unconfigured default gives an actionable model-selection error without starting a provider", async () => {
  const f = fixture();
  f.candidates.mockResolvedValueOnce([]);
  await expect(f.generate(f.request)).rejects.toMatchObject({
    code: "unavailable",
    message:
      "Choose a generation model on the artifact form. This host has no usable generation default.",
  });
  expect(f.createSession).not.toHaveBeenCalled();
});
test("permissions are denied without prompting or granting broader tools", async () => {
  const f = fixture();
  f.run.mockImplementationOnce(async () => {
    f.emit({
      type: "permission_requested",
      provider: "fixture",
      request: { id: "permission", provider: "fixture", name: "write", kind: "tool" },
    });
    return { sessionId: "fixture", finalText: JSON.stringify({ html }), timeline: [] };
  });
  await f.generate(f.request);
  expect(f.permission).toHaveBeenCalledWith("permission", {
    behavior: "deny",
    message: "Artifact generation cannot request interactive approval.",
  });
});
test("failure retains both operation and cleanup errors without a silent model fallback", async () => {
  const primary = new Error("primary"),
    secondary = new Error("close");
  await expect(
    cleanupArtifactOperation(
      async () => {
        throw primary;
      },
      async () => {
        throw secondary;
      },
    ),
  ).rejects.toMatchObject({ cause: primary, errors: [primary, secondary] });
  const f = fixture();
  f.run.mockRejectedValueOnce(primary);
  await expect(f.generate(f.request)).rejects.toBe(primary);
  expect(f.run).toHaveBeenCalledTimes(1);
  expect(f.close).toHaveBeenCalledTimes(1);
});

test("data generation uses an explicit model, accepts only JSON and never returns HTML", async () => {
  const f = fixture();
  f.run.mockResolvedValueOnce({
    sessionId: "fixture",
    finalText: JSON.stringify({ json: ' {"value": 2} ' }),
    timeline: [],
  });
  const result = await f.generateData({
    ...f.request,
    selection: { provider: "fixture", model: "selected" },
  });
  expect(result).toEqual({ json: '{"value":2}', provider: "fixture", model: "selected" });
  expect(f.candidates).not.toHaveBeenCalled();
  expect(f.createSession).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "Artifact data update",
      model: "selected",
      mcpServers: {},
      internal: true,
    }),
    {},
    { persistSession: false },
  );
  expect(f.close).toHaveBeenCalledTimes(1);
});
test("HTML output cannot be accepted as a data update", async () => {
  const f = fixture();
  await expect(
    f.generateData({ ...f.request, selection: { provider: "fixture", model: "selected" } }),
  ).rejects.toThrow();
  expect(f.candidates).not.toHaveBeenCalled();
  expect(f.close).toHaveBeenCalledTimes(1);
});
test("a data-only response must contain valid JSON before it can reach publication", async () => {
  const f = fixture();
  f.run.mockResolvedValueOnce({
    sessionId: "fixture",
    finalText: JSON.stringify({ json: "{invalid" }),
    timeline: [],
  });
  await expect(
    f.generateData({ ...f.request, selection: { provider: "fixture", model: "selected" } }),
  ).rejects.toBeInstanceOf(SyntaxError);
  expect(f.close).toHaveBeenCalledTimes(1);
});
test("an unavailable explicit data model cannot fall through to the configured default", async () => {
  const f = fixture();
  await expect(
    f.generateData({ ...f.request, selection: { provider: "missing", model: "selected" } }),
  ).rejects.toMatchObject({ code: "unavailable" });
  expect(f.candidates).not.toHaveBeenCalled();
  expect(f.createSession).not.toHaveBeenCalled();
});
