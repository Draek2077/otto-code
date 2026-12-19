import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentManager } from "../../agent/agent-manager.js";
import {
  createChatWaitTool,
  discoverTeamProfiles,
  listTeamProfiles,
} from "./collaboration-tools.js";

function fixture() {
  const getAgent = vi.fn<Parameters<typeof createChatWaitTool>[0]["getAgent"]>((id) =>
    id === "missing"
      ? null
      : {
          provider: "test",
          lifecycle: "running",
          internal: id === "hidden",
          owner:
            id === "managed" ? { kind: "daemon", daemonId: "host", executionId: "job" } : undefined,
        },
  );
  const waitForAgentEvent = vi.fn<AgentManager["waitForAgentEvent"]>().mockResolvedValue({
    status: "idle",
    permission: null,
    lastMessage: "finished",
  });
  const host = { getAgent, waitForAgentEvent };
  const tool = createChatWaitTool(host, "caller", () => true)!;
  return { host, tool };
}

describe("collaboration across chats", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it("filters within the team in order, without leaking prompts, cues or other teams", () => {
    const base = {
      name: "Profile",
      provider: "test",
      prompt: "private",
      voice: "private",
      roles: ["worker"],
    };
    const roster = {
      agentTeams: {
        activeTeamId: "team",
        teams: [{ id: "team", name: "Team", memberIds: ["a", "b", "c"] }],
      },
      agentProfiles: [
        { ...base, id: "outside" },
        { ...base, id: "b" },
        { ...base, id: "a", roles: ["writer"] },
        { ...base, id: "c", roles: [] },
      ],
    };
    expect(listTeamProfiles(roster, ["Worker", " writer "])).toEqual([
      { name: "Profile", provider: "test", id: "a", roles: ["writer"] },
      { name: "Profile", provider: "test", id: "b", roles: ["coder"] },
    ]);
    expect(listTeamProfiles(roster, ["unknown"])).toEqual([]);
    expect(listTeamProfiles(roster, []).map((p) => p.id)).toEqual(["a", "b", "c"]);
  });
  it("waits once per id and returns ordered, bounded results without exposing permission contents", async () => {
    const { host, tool } = fixture();
    host.waitForAgentEvent.mockResolvedValueOnce({
      status: "running",
      permission: { id: "private", provider: "test", name: "private", kind: "tool" },
      lastMessage: "head" + "x".repeat(6000) + "tail",
    });
    const result = await tool.handler({ agentIds: ["one", "two", "one"] }, {});
    expect(host.waitForAgentEvent).toHaveBeenCalledTimes(2);
    expect(host.waitForAgentEvent.mock.calls[0][1]?.waitForActive).toBe(true);
    const one = {
      agentId: "one",
      status: "running",
      needsPermission: true,
      lastMessage: expect.stringMatching(/^headx{3196}\n.*truncated.*\nx{796}tail$/),
    };
    expect(result.structuredContent).toEqual({
      results: [one, { agentId: "two", status: "idle", lastMessage: "finished" }, one],
    });
  });
  it.each(["missing", "hidden", "managed", "caller"])(
    "preflights every id before subscribing when a target is %s",
    async (id) => {
      const { host, tool } = fixture();
      await expect(tool.handler({ agentIds: ["allowed", id] }, {})).rejects.toThrow();
      expect(host.waitForAgentEvent).not.toHaveBeenCalled();
    },
  );
  it("honors current and retained provider restrictions before any read", async () => {
    const { host } = fixture();
    for (const denied of ["wait_for_chats", "get_agent_activity", "get_agent_status"]) {
      expect(createChatWaitTool(host, "caller", (name) => name !== denied)).toBeUndefined();
      const tool = createChatWaitTool(
        host,
        "caller",
        () => true,
        async (name, provider) => name !== denied || provider !== "test",
      )!;
      await expect(tool.handler({ agentIds: ["allowed"] }, {})).rejects.toThrow("disabled");
    }
    expect(host.waitForAgentEvent).not.toHaveBeenCalled();
  });
  it("retains completed replies and releases unfinished waits at the deadline", async () => {
    vi.useFakeTimers();
    const { host, tool } = fixture();
    host.waitForAgentEvent.mockImplementationOnce(() => new Promise(() => {}));
    const response = tool.handler({ agentIds: ["slow", "fast"], timeoutSeconds: 1 }, {});
    await vi.advanceTimersByTimeAsync(1000);
    expect((await response).structuredContent).toEqual({
      results: [
        { agentId: "slow", timedOut: true, status: "running", lastMessage: null },
        { agentId: "fast", status: "idle", lastMessage: "finished" },
      ],
    });
    expect(host.waitForAgentEvent.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("propagates caller cancellation even during an outstanding history read", async () => {
    vi.useFakeTimers();
    const { host, tool } = fixture();
    host.waitForAgentEvent.mockImplementation(() => new Promise(() => {}));
    const caller = new AbortController();
    const response = tool.handler(
      { agentIds: ["slow"], timeoutSeconds: 30 },
      { signal: caller.signal },
    );
    caller.abort(new Error("caller left"));
    await expect(response).rejects.toThrow("caller left");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("propagates a failed read and unsubscribes other waits", async () => {
    const { host, tool } = fixture();
    host.waitForAgentEvent
      .mockRejectedValueOnce(new Error("history unavailable"))
      .mockImplementationOnce(() => new Promise(() => {}));
    await expect(tool.handler({ agentIds: ["broken", "slow"] }, {})).rejects.toThrow(
      "history unavailable",
    );
    expect(host.waitForAgentEvent.mock.calls[1][1]?.signal?.aborted).toBe(true);
  });
});

describe("workspace profile discovery", () => {
  const roster = {
    agentProfiles: [
      {
        id: "coordinate",
        name: "Coordinator",
        provider: "test",
        roles: ["chatter", "coder"],
        personalityPrompt: "private",
      },
      { id: "gone", name: "Old model", provider: "test", roles: ["coder"], model: "gone" },
      { id: "mode", name: "Missing mode", provider: "test", roles: ["coder"], modeId: "removed" },
      { id: "writer", name: "Writer", provider: "other", roles: ["writer"] },
    ],
  };
  it("checks only matching providers once and resolves default models with creation rules", async () => {
    const listProviders = vi.fn(async () => [
      {
        provider: "test",
        enabled: true,
        status: "ready" as const,
        modes: [],
        models: [
          { id: "first", label: "First" },
          { id: "default", label: "Default", isDefault: true },
        ],
      },
    ]);
    const profiles = await discoverTeamProfiles(roster, ["coder"], "/repo", { listProviders });
    expect(listProviders).toHaveBeenCalledExactlyOnceWith({
      cwd: "/repo",
      providers: ["test"],
      wait: true,
    });
    expect(profiles).toMatchObject([
      { id: "coordinate", model: "default", tier: "coordinator", canLaunch: true, available: true },
      { id: "gone", available: false, unavailableReason: expect.stringContaining("model") },
      { id: "mode", available: false, unavailableReason: expect.stringContaining("settings") },
    ]);
    expect(JSON.stringify(profiles)).not.toContain("private");
  });
  it("never probes outside a scoped request and keeps the roster readable if discovery fails", async () => {
    const listProviders = vi.fn().mockRejectedValue(new Error("private provider detail"));
    expect(await discoverTeamProfiles(roster, ["unknown"], "/repo", { listProviders })).toEqual([]);
    const plain = await discoverTeamProfiles(roster, undefined, undefined, { listProviders });
    expect(plain).toHaveLength(4);
    expect(plain[0]).not.toHaveProperty("available");
    expect(listProviders).not.toHaveBeenCalled();
    const failed = await discoverTeamProfiles(roster, ["writer"], "/repo", { listProviders });
    expect(failed).toMatchObject([{ id: "writer", available: false }]);
    expect(JSON.stringify(failed)).not.toContain("private");
  });
});
