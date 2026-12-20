import { expect, test, vi } from "vitest";
import {
  createAgentMessageDelivery,
  createMemoryAgentMessageQueueStore,
} from "../agent/agent-messages/index.js";

function setup() {
  const store = createMemoryAgentMessageQueueStore();
  const dispatch = vi.fn<Parameters<typeof createAgentMessageDelivery>[0]["dispatch"]>(
    async (request) => {
      if (!request.admit()) throw new Error("Stopped");
      return "turn_started" as const;
    },
  );
  const options = { store, dispatch, isRunning: () => true, onError: vi.fn() };
  const delivery = createAgentMessageDelivery(options);
  async function queue() {
    return Promise.all(
      ["first", "second"].map((text) =>
        delivery.enqueue({
          recipientId: "chat",
          messageId: text,
          text,
          attachments: [{ type: "text", text: text + "-attachment" }],
          activeTurnBehavior: "queue",
        }),
      ),
    );
  }
  return { store, options, delivery, queue, dispatch };
}

test("Send all creates a single prompt in the persisted order and settles every receipt", async () => {
  const { delivery, queue, dispatch, store } = setup();
  const receipts = await queue();
  const move = { messageId: "second", step: -1, expectedNeighborId: "first" } as const;
  expect(await delivery.move("chat", move)).toBe(true);
  expect(await delivery.move("chat", move)).toBe(false);
  expect(await delivery.sendAll("chat", ["first", "second"], "steer")).toBe(false);
  expect(await delivery.sendAll("chat", ["second", "first"], "steer")).toBe(true);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch.mock.calls[0]?.[0]).toMatchObject({
    messageIds: ["second", "first"],
    activeTurnBehavior: "steer",
    prompt: [
      { type: "text", text: "second\n\nfirst" },
      { type: "text", text: "second-attachment" },
      { type: "text", text: "first-attachment" },
    ],
  });
  expect(await Promise.all(receipts.map((receipt) => receipt.dispatched))).toEqual([
    "turn_started",
    "turn_started",
  ]);
  expect(await store.listAll()).toEqual([]);
  await delivery.close();
});

test("a failed combined dispatch retains all original messages and attachments", async () => {
  const { delivery, queue, dispatch, store } = setup();
  await queue();
  dispatch.mockRejectedValueOnce(new Error("provider unavailable"));
  const before = await store.listAll();
  expect(await delivery.sendAll("chat", ["first", "second"], "interrupt")).toBe(false);
  for (const item of before) item.held = true;
  expect(await store.listAll()).toEqual(before);
  await delivery.close();
});

test("restart recognizes the combined receipt without replaying its other messages", async () => {
  const { delivery, queue, options, store, dispatch } = setup();
  await queue();
  await delivery.close();
  await store.markDispatching("chat", ["first", "second"], "2026-12-19T00:00:00Z", true);
  const restored = createAgentMessageDelivery({
    ...options,
    readHistory: async () => [
      { type: "user_message", text: "first\n\nsecond", clientMessageId: "first" },
    ],
  });
  await restored.start();
  await restored.close();
  expect(await store.listAll()).toEqual([]);
  expect(dispatch).not.toHaveBeenCalled();
});
