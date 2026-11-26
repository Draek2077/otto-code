import type { Page } from "@playwright/test";
import { daemonWsRoutePattern } from "./daemon-port";

// The daemon and submission path stay real; this adapter supplies the transient
// Claude prediction stream to a deterministic mock conversation.
export async function installPromptPredictions(page: Page, agentId: string, maximum = 12) {
  let turns = 0;
  let rejected = false;
  const sent: string[] = [];
  const supportedAgents = new Set([agentId]);
  const prompt = "Continue the suggested work.";
  function labelProvider(value: unknown): void {
    if (!value || typeof value !== "object") return;
    if (
      "id" in value &&
      typeof value.id === "string" &&
      supportedAgents.has(value.id) &&
      "provider" in value &&
      value.provider === "mock"
    )
      value.provider = "claude";
    for (const child of Object.values(value)) labelProvider(child);
  }
  await page.routeWebSocket(daemonWsRoutePattern(), (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const frame = JSON.parse(message.toString());
      const request = frame.message;
      if (request?.type === "send_agent_message_request" && request.agentId === agentId) {
        sent.push(request.text);
        if (rejected) {
          rejected = false;
          socket.send(
            JSON.stringify({
              ...frame,
              message: {
                type: "send_agent_message_response",
                payload: {
                  requestId: request.requestId,
                  agentId,
                  accepted: false,
                  error: "Prediction send rejected for this check",
                },
              },
            }),
          );
          return;
        }
      }
      server.send(message);
    });
    server.onMessage((message) => {
      const frame = JSON.parse(message.toString());
      labelProvider(frame);
      socket.send(JSON.stringify(frame));
      const payload = frame.message?.payload;
      if (payload?.agentId !== agentId || payload.event?.type !== "turn_completed") return;
      turns++;
      if (turns > maximum) return;
      socket.send(
        JSON.stringify({
          ...frame,
          message: {
            type: "agent_stream",
            payload: {
              agentId,
              subscriptionId: payload.subscriptionId,
              timestamp: payload.timestamp,
              event: { type: "prompt_suggestion", provider: "claude", suggestion: prompt },
            },
          },
        }),
      );
    });
  });
  return {
    prompt,
    sent,
    turns: () => turns,
    includeAgent: (id: string) => supportedAgents.add(id),
    rejectNext: () => {
      rejected = true;
    },
  };
}
