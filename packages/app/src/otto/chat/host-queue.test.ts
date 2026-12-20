import { afterEach, expect, it, vi } from "vitest";
import { createAgentQueueModel } from "@/agent-queue/model";
import {
  queuedItem,
  queueOf,
  startAgentQueueDaemon,
  type AgentQueueDaemon,
} from "@/test/agent-queue-daemon";
import { queueBatch, queueNeighbor } from "./host-queue";

const daemons: AgentQueueDaemon[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(daemons.splice(0).map((daemon) => daemon.close()));
});

async function observe() {
  const daemon = await startAgentQueueDaemon({
    features: { agentMessageQueue: true, ottoQueueActions: true },
  });
  daemons.push(daemon);
  await daemon.publish("chat", queueOf("a", "b", "c"));
  const model = createAgentQueueModel({ serverId: "host", agentId: "chat", host: daemon.host });
  model.subscribe(() => {});
  await daemon.settle();
  return { daemon, model };
}

it("claims both neighboring rows and respects host refusal without changing order", async () => {
  const { daemon, model } = await observe();
  const move = vi.spyOn(daemon.client, "moveAgentQueueItem").mockResolvedValue({ moved: false });
  expect(await model.move("a", 1, "c")).toBeNull();
  const request = model.move("a", 1, "b");
  expect(model.getSnapshot().busy).toEqual(new Set(["a", "b"]));
  expect(await model.withdraw("b")).toBeNull();
  expect(await request).toEqual({ moved: false });
  expect(move).toHaveBeenCalledExactlyOnceWith("chat", "a", 1, "b");
  expect(queueBatch(model.getSnapshot())).toEqual(["a", "b", "c"]);
});

it("binds Send all to the ordered snapshot and releases all rows after a transport failure", async () => {
  const { daemon, model } = await observe();
  const send = vi
    .spyOn(daemon.client, "sendAllAgentQueueItems")
    .mockRejectedValue(new Error("Lost response"));
  expect(await model.sendAll(["a", "c", "b"], "steer")).toBeNull();
  const pending = model.sendAll(["a", "b", "c"], "steer");
  expect(model.getSnapshot().busy).toEqual(new Set(["a", "b", "c"]));
  const duplicate = model.sendAll(["a", "b", "c"], "steer");
  await expect(pending).rejects.toThrow("Lost response");
  expect(await duplicate).toBeNull();
  expect(send).toHaveBeenCalledExactlyOnceWith("chat", ["a", "b", "c"], "steer");
  expect(queueBatch(model.getSnapshot())).toEqual(["a", "b", "c"]);
});

it("does not move across provider switches or include dispatching messages", async () => {
  const { model } = await observe();
  for (const item of [
    queuedItem("b", { providerSwitch: { provider: "codex" } }),
    queuedItem("b", { state: "dispatching" }),
  ]) {
    const queue = { ...model.getSnapshot(), items: [queuedItem("a"), item, queuedItem("c")] };
    expect(queueNeighbor(queue, "a", 1)).toBeNull();
    expect(queueNeighbor(queue, "c", -1)).toBeNull();
    expect(queueBatch(queue)).toBeNull();
  }
});
