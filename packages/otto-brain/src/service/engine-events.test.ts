import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { serveEngineEvents } from "./engine-events.js";
import { BrainEventDecoder } from "./event-decoder.js";
import { BrainLogPublisher, BrainStatusPublisher } from "./status-events.js";

it("drains a large replay before delivering live logs without losing the status stream", async () => {
  const logs = new BrainLogPublisher();
  const status = new BrainStatusPublisher();
  status.setSource(async () => ({ instanceId: "test", state: "ready" }));
  for (let i = 0; i < 500; i++) logs.publish("x".repeat(1000));
  const server = createServer({ highWaterMark: 4096 }, (_request, response) => {
    serveEngineEvents(response, status, logs, "test");
    logs.publish("live");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing loopback port");
    const response = await fetch("http://127.0.0.1:" + address.port + "/__host/events", {
      signal: AbortSignal.timeout(4000),
    });
    const indices: unknown[] = [];
    let state: unknown;
    const events = new BrainEventDecoder(({ event, data }) => {
      if (event === "status") state = data.state;
      else indices.push(data.index);
    });
    const decoder = new TextDecoder();
    for await (const chunk of response.body!) {
      events.push(decoder.decode(chunk, { stream: true }));
      if (indices.length >= 501 && state) break;
    }
    expect(indices).toEqual(Array.from({ length: 501 }, (_, index) => index));
    expect(state).toBe("ready");
  } finally {
    status.close();
    server.closeAllConnections();
    server.close();
  }
});
