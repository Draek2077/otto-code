import type { ServerResponse } from "node:http";
import { PassThrough } from "node:stream";
import type { BrainLogPublisher, BrainStatusPublisher } from "./status-events.js";

// A replay can contain 512 KiB of logs, up to 6x larger after JSON escaping,
// plus the status snapshot and per-event envelopes.
const MAX_PENDING_BYTES = 4 * 1024 * 1024;

/** A slow reader reconnects to a complete snapshot instead of growing an unbounded queue. */
export function serveEngineEvents(
  response: ServerResponse,
  status: BrainStatusPublisher,
  logs: BrainLogPublisher,
  instanceId: string,
): void {
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-store",
    "x-accel-buffering": "no",
  });
  // Both publishers replay synchronously. Let pipe pause on a full socket and
  // resume on drain, keeping new events ordered behind the replay.
  const output = new PassThrough();
  output.pipe(response);
  output.write(": Brain events\n\n");
  let unsubscribeStatus = () => {};
  let unsubscribeLogs = () => {};
  let closed = false;
  let stalled: NodeJS.Timeout | undefined;
  const teardown = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    clearTimeout(stalled);
    output.destroy();
    unsubscribeStatus();
    unsubscribeLogs();
  };
  const disconnect = () => {
    teardown();
    response.destroy();
  };
  const send = (frame: string) => {
    if (closed || response.destroyed) return;
    const bytes = Buffer.byteLength(frame);
    if (
      bytes > 256 * 1024 ||
      output.writableLength + output.readableLength + bytes > MAX_PENDING_BYTES
    ) {
      disconnect();
      return;
    }
    if (!output.write(frame) && !stalled) {
      stalled = setTimeout(disconnect, 15000);
      stalled.unref();
      output.once("drain", () => {
        clearTimeout(stalled);
        stalled = undefined;
      });
    }
  };
  const write = (event: string, data: unknown) =>
    send(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const heartbeat = setInterval(() => send(": keepalive\n\n"), 15000);
  heartbeat.unref();
  response.once("close", teardown);
  response.once("error", teardown);
  unsubscribeStatus = status.subscribe(
    (snapshot) => write("status", snapshot),
    () => {
      teardown();
      response.end();
    },
  );
  unsubscribeLogs = logs.subscribe((line, index) => write("log", { line, index, instanceId }));
  // subscribe can synchronously replay a snapshot and discover a closed reader.
  if (closed) {
    unsubscribeStatus();
    unsubscribeLogs();
  }
}
