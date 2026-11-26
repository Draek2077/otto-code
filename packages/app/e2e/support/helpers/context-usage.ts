import type { Page } from "@playwright/test";
import type { ContextUsageReport } from "@getpaseo/plugin/otto/context-usage";
import type { AgentUsage } from "@getpaseo/protocol/agent-types";
import { daemonWsRoutePattern } from "./daemon-port";

/** Controls only the optional usage inspection; chat, layout and menu behavior use the real app. */
export async function installContextUsageDetails(
  page: Page,
  agentId: string,
  answer: () => Promise<ContextUsageReport | null>,
  supported = true,
  currentRequest?: Pick<
    AgentUsage,
    "inputTokens" | "outputTokens" | "cachedInputTokens" | "reasoningOutputTokens"
  >,
) {
  const requests: unknown[] = [];
  function supplyCurrentRequest(value: unknown): void {
    if (!currentRequest || !value || typeof value !== "object") return;
    if (
      "id" in value &&
      value.id === agentId &&
      "lastUsage" in value &&
      value.lastUsage &&
      typeof value.lastUsage === "object"
    )
      Object.assign(value.lastUsage, currentRequest);
    for (const child of Object.values(value)) supplyCurrentRequest(child);
  }
  await page.routeWebSocket(daemonWsRoutePattern(), (socket) => {
    const server = socket.connectToServer();
    socket.onMessage(async (message) => {
      const frame = JSON.parse(message.toString());
      const request = frame.message;
      if (
        request?.type === "plugin.rpc.invoke.request" &&
        request.method === "context.usage.read.request" &&
        request.input.agentId === agentId
      ) {
        requests.push(request.input);
        const report = await answer();
        socket.send(
          JSON.stringify({
            ...frame,
            message: {
              type: "plugin.rpc.invoke.response",
              payload: {
                requestId: request.requestId,
                output: report
                  ? { ok: true, value: report }
                  : {
                      ok: false,
                      error: {
                        code: "unavailable",
                        message: "Context details temporarily unavailable.",
                      },
                    },
              },
            },
          }),
        );
        return;
      }
      server.send(message);
    });
    server.onMessage((message) => {
      const frame = JSON.parse(message.toString());
      const payload = frame.message?.payload;
      supplyCurrentRequest(frame);
      if (frame.message?.type === "status" && payload?.status === "server_info")
        payload.features = { ...payload.features, ottoContextUsage: supported };
      socket.send(JSON.stringify(frame));
    });
  });
  return requests;
}

export const nativeContextUsage: ContextUsageReport = {
  capturedAt: "2026-11-25T12:00:00Z",
  usedTokens: 32000,
  maxTokens: 128000,
  totalSource: "reported",
  statistics: {
    inputTokens: 28000,
    cachedInputTokens: 20000,
    cacheCreationInputTokens: 1000,
    outputTokens: 4000,
    reasoningOutputTokens: 3000,
  },
  breakdown: {
    source: "provider",
    categories: [
      { name: "Messages", tokens: 20000, kind: "used" },
      { name: "System prompt", tokens: 5000, kind: "used" },
      { name: "Tools", tokens: 4000, kind: "used" },
      { name: "Memory files", tokens: 2000, kind: "used" },
      { name: "Skills", tokens: 1000, kind: "used" },
      { name: "Autocompact buffer", tokens: 16000, kind: "buffer" },
      { name: "Free space", tokens: 80000, kind: "free" },
      { name: "MCP tools", tokens: 35000, kind: "deferred" },
    ],
  },
};
