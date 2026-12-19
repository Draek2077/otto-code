import { expect, it, vi } from "vitest";
import { DaemonClient, type DaemonTransport } from "@getpaseo/client/internal/daemon-client";
import {
  ArtifactSelection,
  createArtifact,
  createArtifactWithEffort,
} from "@getpaseo/plugin/otto/artifacts";
import {
  PluginRpcInvokeRequestSchema,
  ServerInfoStatusPayloadSchema,
} from "@getpaseo/protocol/messages";
import { ottoArtifactCapabilities } from "./capabilities.js";
import { ArtifactDaemonService } from "./service.js";

const input = {
  scope: { hostId: "fixture", target: { kind: "project", id: "project" } },
  name: "Report",
  description: "Synthetic request",
  selection: { provider: "fixture", model: "chosen", thinkingOptionId: "deep" },
};
// Before manual effort, the create RPC used the unextended selection schema.
const previousInput = createArtifact.input.extend({ selection: ArtifactSelection.optional() });
const oldFeatures = { ottoArtifacts: true, ottoRolePickers: true };
const currentFeatures = ottoArtifactCapabilities({
  supportsBuiltinRpc: (id) => id === "otto-artifacts",
});

it("advertises effort and filtering only with the Artifacts owner and keeps old handshakes parseable", () => {
  expect(ottoArtifactCapabilities(undefined)).toEqual({
    ottoArtifacts: false,
    ottoArtifactCreationEffort: false,
    ottoArtifactStatusFilter: false,
  });
  expect(
    ottoArtifactCapabilities({ supportsBuiltinRpc: () => false }).ottoArtifactCreationEffort,
  ).toBe(false);
  expect(currentFeatures).toEqual({
    ottoArtifacts: true,
    ottoArtifactCreationEffort: true,
    ottoArtifactStatusFilter: true,
  });
  const info = {
    status: "server_info",
    serverId: "fixture",
    version: "0.9.35",
    protocolVersion: 1,
  };
  const schema = ServerInfoStatusPayloadSchema.in;
  const beforeFilter = schema.extend({
    features: schema.shape.features.unwrap().omit({ ottoArtifactStatusFilter: true }).optional(),
  });
  const effortOnly = { ottoArtifacts: true, ottoArtifactCreationEffort: true };
  expect(beforeFilter.parse({ ...info, features: currentFeatures }).features).toEqual(effortOnly);
  expect(
    ServerInfoStatusPayloadSchema.parse({ ...info, features: effortOnly }).features
      ?.ottoArtifactStatusFilter,
  ).toBeUndefined();
  const previous = schema.extend({
    features: schema.shape.features
      .unwrap()
      .omit({ ottoArtifactCreationEffort: true, ottoArtifactStatusFilter: true })
      .optional(),
  });
  expect(previous.parse({ ...info, features: currentFeatures }).features).toEqual({
    ottoArtifacts: true,
  });
  expect(
    ServerInfoStatusPayloadSchema.parse({ ...info, features: oldFeatures }).features
      ?.ottoArtifactCreationEffort,
  ).toBeUndefined();
});

// Run the actual client's hello, queued write and response correlation against
// an in-memory transport. Both builds intentionally report the same version.
async function queuedRequest(features: Record<string, boolean>, method: string) {
  let open!: () => void;
  let message!: (payload: unknown) => void;
  const sent: string[] = [];
  const transport: DaemonTransport = {
    send(value) {
      if (typeof value === "string") sent.push(value);
    },
    close() {},
    onOpen(handler) {
      open = handler;
      return () => {};
    },
    onMessage(handler) {
      message = (payload) => handler(JSON.stringify({ type: "session", message: payload }), false);
      return () => {};
    },
    onClose() {
      return () => {};
    },
    onError() {
      return () => {};
    },
  };
  const client = new DaemonClient({
    url: "ws://fixture.invalid",
    clientId: "fixture",
    clientType: "browser",
    transportFactory: () => transport,
    reconnect: { enabled: false },
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  });
  try {
    const connected = client.connect();
    open();
    const response = client.invokePluginRpc("otto-artifacts", method, input);
    expect(sent.map((line) => JSON.parse(line).type)).toEqual(["hello"]);
    expect(JSON.parse(sent[0]).protocolVersion).toBe(1);
    message({
      type: "status",
      payload: {
        status: "server_info",
        serverId: "fixture",
        version: "0.9.35",
        protocolVersion: 1,
        features,
      },
    });
    await connected;
    const requests = sent
      .map((line) => JSON.parse(line).message)
      .filter((row) => row?.type === "plugin.rpc.invoke.request");
    expect(requests).toHaveLength(1);
    const request = PluginRpcInvokeRequestSchema.parse(requests[0]);
    message({
      type: "plugin.rpc.invoke.response",
      payload: { requestId: request.requestId, output: null },
    });
    await response;
    return { features: client.getLastServerInfoMessage()?.features, request };
  } finally {
    await client.close();
  }
}

it("the ordinary RPC can silently lose effort on a compatible host with the previous parser", async () => {
  const { features, request } = await queuedRequest(oldFeatures, createArtifact.name);
  expect(features?.ottoArtifacts).toBe(true);
  expect(features?.ottoArtifactCreationEffort).toBeUndefined();
  expect(request.method).toBe(createArtifact.name);
  expect(request.input).toMatchObject(input);
  expect(previousInput.parse(request.input).selection).toEqual({
    provider: "fixture",
    model: "chosen",
  });
  // The intermediate AR04 build understood this field but had the same advertised features.
  expect(createArtifact.input.parse(request.input).selection).toEqual(input.selection);
});

it("a queued effort request cannot match the previous host's ordinary creation handler", async () => {
  const { request } = await queuedRequest(oldFeatures, createArtifactWithEffort.name);
  const oldCreate = vi.fn();
  if (request.method === createArtifact.name) oldCreate(previousInput.parse(request.input));
  expect(request.method).toBe(createArtifactWithEffort.name);
  expect(oldCreate).not.toHaveBeenCalled();
});

it("an updated owner requires the effort and dispatches the exact request once", async () => {
  const { features, request } = await queuedRequest(currentFeatures, createArtifactWithEffort.name);
  expect(features?.ottoArtifactCreationEffort).toBe(true);
  const service = new ArtifactDaemonService({
    hostId: "fixture",
    home: "/fixture",
    workspaces: { get: vi.fn() },
    metadata: { read: vi.fn(), update: vi.fn() },
    projects: vi.fn(),
    generation: vi.fn(),
  });
  // Stop at admission, before any storage or generation.
  const create = vi.spyOn(service, "create").mockRejectedValue(new Error("stop before admission"));
  await service.invoke(request.method, previousInput.parse(request.input));
  expect(create).not.toHaveBeenCalled();
  await service.invoke(request.method, request.input);
  expect(create).toHaveBeenCalledExactlyOnceWith(input);
});
