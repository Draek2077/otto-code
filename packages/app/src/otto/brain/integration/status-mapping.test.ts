import { expect, test } from "vitest";
import { BrainStatusSchema } from "@getpaseo/protocol/otto/brain";
import type { BrainConnectionStateSnapshot } from "./connection-state";
import { statusToView, screenAccess, sidebarPresentation } from "./status-mapping";
import { deriveBrainActivity, deriveBrainState } from "../state";
import {
  resolveBrainAvailability,
  resolveBrainOverviewPhase,
  resolveBrainOverviewError,
} from "../screens/brain-availability";

test("sidebar bootstrap never inserts a provisional disabled-host row but keeps enabled host failure visible", () => {
  const initial = {
    serverId: "host",
    enabled: undefined,
    connection: "connecting" as const,
    status: null,
  };
  expect(sidebarPresentation(initial)).toMatchObject({ visible: false });
  expect(sidebarPresentation({ ...initial, enabled: false })).toMatchObject({ visible: false });
  expect(
    sidebarPresentation({ ...initial, enabled: true, connection: "disconnected" }),
  ).toMatchObject({ visible: true, state: "unreachable", label: "Brain - unreachable" });
});

function fixture(): BrainConnectionStateSnapshot {
  const capabilities = Object.fromEntries(
    Object.keys(BrainStatusSchema.shape.capabilities.shape).map((key) => [
      key,
      key === "apiVersion" ? 3 : true,
    ]),
  );
  const status = BrainStatusSchema.parse({
    instanceId: "host",
    running: true,
    reachable: true,
    state: "ready",
    version: "fixture",
    model: "First",
    modelId: "a",
    queued: 0,
    jobRevision: 0,
    libraryRevision: 0,
    ownerSettingsRevision: "owner-revision",
    telemetry: { requests: 0, ok: 0, reasoningOnly: 0, truncated: 0, warning: null },
    jobs: [],
    capabilities,
    scheduler: { waitingModelIds: {} },
    residents: ["a", "b"].map((id) => ({
      residentId: `resident-${id}`,
      modelId: id,
      model: id,
      state: "ready",
      loadSeconds: 1,
      vramBytes: 100,
      startedAt: "start",
      reasoning: id === "a",
      slots: {
        total: 1,
        busy: 1,
        idle: 0,
        prefill: 0,
        decode: 1,
        threads: [
          {
            slot: 0,
            phase: "decode",
            promptTokens: 1,
            generatedTokens: 2,
            promptTokensPerSecond: 3,
            tokensPerSecond: 4,
          },
        ],
      },
      inference: {
        activeRequests: 1,
        processing: 0,
        thinking: id === "a" ? 1 : 0,
        generating: id === "b" ? 1 : 0,
        slotStages: { "0": id === "a" ? "thinking" : "generating" },
      },
    })),
  });
  return {
    connection: {
      version: 1,
      revision: "revision",
      config: {
        enabled: true,
        autoStart: false,
        mode: "local",
        remote: { host: "", port: 1234, secure: false, certFingerprint: null },
      },
      credential: { stored: false, effectiveSource: "none" },
    },
    owner: null,
    ownerError: null,
    feed: {
      status,
      connection: "connected",
      cursor: "cursor",
      controlRevision: "revision",
      logs: [],
      firstLogIndex: 0,
      nextLogIndex: 0,
      error: null,
    },
    localRunning: true,
    endpoint: "http://actual:1234",
    loading: false,
    connected: true,
    error: null,
  };
}
test.each([
  "https://owner.example.test:1234",
  "http://127.0.0.1:4567",
  "https://[2001:db8::1]:8443",
  null,
])("Overview preserves the daemon endpoint %s even without owner settings", (endpoint) => {
  const state = fixture();
  state.endpoint = endpoint;
  expect(statusToView(state, null).endpoint).toBe(endpoint);
});

test("dual brains retain resident-qualified slot identity and distinct actual proxy stages", () => {
  const status = statusToView(fixture(), null);
  expect(status.slots?.threads).toMatchObject([
    { modelId: "a", residentId: "resident-a", slot: 0, stage: "thinking" },
    { modelId: "b", residentId: "resident-b", slot: 0, stage: "generating" },
  ]);
  expect(deriveBrainActivity(status)).toMatchObject({
    kind: "split",
    slots: ["thinking", "generating"],
  });
});
test("an unloaded reachable Brain host is idle rather than being reported off", () => {
  const state = fixture();
  if (!state.feed?.status) throw new Error("Fixture status missing");
  state.feed.status = {
    ...state.feed.status,
    state: "stopped",
    model: null,
    modelId: null,
    residents: [],
  };
  expect(deriveBrainState(statusToView(state, null))).toBe("idle");
});

test.each(["rescore", undefined] as const)(
  "owner-only benchmark %s does not animate an unloaded model or hide a resident job",
  (benchmarkMode) => {
    const state = fixture();
    if (!state.feed?.status) throw new Error("Fixture status missing");
    const replay = {
      id: "replay",
      operation: "benchmark" as const,
      benchmarkMode,
      state: "running" as const,
      createdAt: "created",
      startedAt: "started",
      finishedAt: null,
      error: null,
      subject: { modelId: null, catalogModelId: null, repo: null, quant: null },
    };
    state.feed.status = {
      ...state.feed.status,
      state: "stopped",
      model: null,
      modelId: null,
      residents: [],
      jobs: [replay],
    };
    expect(deriveBrainState(statusToView(state, null))).toBe("idle");
    state.feed.status.jobs.push({
      ...replay,
      id: "live-benchmark",
      benchmarkMode: undefined,
      subject: { ...replay.subject, modelId: "resident-model" },
    });
    expect(deriveBrainState(statusToView(state, null))).toBe("benchmarking");
  },
);
test("the Logs tab stays mounted while the same Brain reconnects", () => {
  const state = fixture();
  if (!state.feed) throw new Error("Fixture feed missing");
  for (const connection of ["disconnected", "connecting"] as const) {
    state.feed.connection = connection;
    state.feed.error =
      connection === "disconnected" ? "The Brain host event feed disconnected" : null;
    const status = statusToView(state, null);
    expect(resolveBrainAvailability({ isConnected: true, status, viewingLogs: true })).toBeNull();
    expect(
      resolveBrainAvailability({ isConnected: false, status, viewingLogs: true }),
    ).not.toBeNull();
    if (connection === "disconnected")
      expect(resolveBrainAvailability({ isConnected: true, status })).not.toBeNull();
  }
});

test("Overview distinguishes a disconnected local feed from a stopped process", () => {
  const state = fixture();
  if (!state.feed) throw new Error("Fixture feed missing");
  state.feed.connection = "disconnected";
  state.feed.error = "The Brain host event feed disconnected";
  const status = statusToView(state, null);
  const phase = resolveBrainOverviewPhase(status);
  expect(phase).toBe("reconnecting");
  expect(
    resolveBrainOverviewError({
      isConnected: true,
      error: null,
      phase,
      lastError: status.lastError,
    }),
  ).toBeNull();
  state.localRunning = false;
  expect(resolveBrainOverviewPhase(statusToView(state, null))).toBe("stopped");
  state.localRunning = true;
  state.feed.connection = "connected";
  state.feed.error = null;
  expect(resolveBrainOverviewPhase(statusToView(state, null))).toBe("running");
});
test("disconnect invalidates old resident activity and remote write permission", () => {
  const state = fixture();
  if (!state.feed || !state.connection) throw new Error("Fixture connection missing");
  state.connection.config.mode = "remote";
  state.feed.connection = "disconnected";
  const status = statusToView(state, null);
  expect(status).toMatchObject({
    running: false,
    reachable: false,
    residents: [],
    slots: { threads: [] },
    capabilities: { writable: false },
    activity: { kind: null },
  });
  expect(deriveBrainState(status)).toBe("unreachable");
});
test("read-only Remote Brain keeps its management readouts without gaining write permission", () => {
  const state = fixture();
  if (!state.connection || !state.feed?.status) throw new Error("Fixture status missing");
  state.connection.config.mode = "remote";
  state.feed.status.capabilities.writable = false;
  expect(screenAccess(state)).toMatchObject({ manage: true, hfSearch: true });
  expect(statusToView(state, null).capabilities.writable).toBe(false);
});

test("Remote restart presentation follows the actual owner's advertised capability", () => {
  const state = fixture();
  if (!state.connection || !state.feed?.status) throw new Error("Fixture status missing");
  state.connection.config.mode = "remote";
  delete state.feed.status.capabilities.restart;
  expect(statusToView(state, null).capabilities.restart).toBe(false);
  state.feed.status.capabilities.restart = true;
  expect(statusToView(state, null).capabilities.restart).toBe(true);
});
