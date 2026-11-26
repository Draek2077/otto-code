import { test, expect } from "../support/fixtures";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { holdAssistantStream } from "../support/helpers/agent-timeline-gate";
import { daemonWsRoutePattern } from "../support/helpers/daemon-port"; // OTTO(codex-boundary)
import {
  withAcpStreamingMarkdown,
  requestAcpMarkdown,
  expectAcpMarkdown,
  reloadAcpMarkdown,
} from "../support/helpers/acp-streaming-markdown";
import {
  expectFinishedMarkdown,
  expectReloadedMarkdown,
  expectUnfinishedBold,
  expectUnfinishedLink,
  requestStreamingMarkdown,
  withStreamingMarkdown,
} from "../support/helpers/streaming-markdown";

// OTTO(codex-boundary): older hosts decorate Codex messages; authored rules remain Markdown.
for (const provider of ["codex", "mock"]) {
  test(`assistant boundary decoration is hidden only for Codex (${provider})`, async ({ page }) => {
    const source = "\n\n---\n\nFirst paragraph.\n\n---\n\nSecond paragraph.";
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "assistant-boundary-",
      title: "Assistant boundaries",
      featureValues: {
        mockStreamingAssistantResponse: source,
        mockStreamingAssistantIntervalMs: 5,
      },
    });
    try {
      await page.routeWebSocket(daemonWsRoutePattern(), (socket) => {
        const server = socket.connectToServer();
        socket.onMessage((message) => server.send(message));
        server.onMessage((message) => {
          const frame = JSON.parse(message.toString());
          function label(value: unknown): void {
            if (!value || typeof value !== "object") return;
            if ("id" in value && value.id === agent.agentId && "provider" in value)
              value.provider = provider;
            for (const child of Object.values(value)) label(child);
          }
          label(frame);
          socket.send(JSON.stringify(frame));
        });
      });
      await openAgentRoute(page, agent);
      await agent.client.sendAgentMessage(agent.agentId, "Show the reply.");
      await agent.client.waitForFinish(agent.agentId, 30_000);
      const message = page.getByTestId("assistant-message").last();
      await expect(message).toContainText("Second paragraph.");
      await expect(message.locator("hr")).toHaveCount(provider === "codex" ? 1 : 2);
      await page.reload();
      await expect(message).toContainText("Second paragraph.");
      await expect(message.locator("hr")).toHaveCount(provider === "codex" ? 1 : 2);
    } finally {
      await agent.cleanup();
    }
  });
}

// OTTO(markdown-math): complete formulas arrive progressively through the real chat renderer.
test("LaTeX math appears as its delimiters complete and survives reload", async ({
  page,
}, info) => {
  const source = String.raw`Inline $x^2+1$ stays in prose.

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

Finished.`;
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "streaming-math-",
    title: "Streaming formulas",
    featureValues: { mockStreamingAssistantResponse: source, mockStreamingAssistantIntervalMs: 40 },
  });
  const stream = await holdAssistantStream(page, agent.agentId);
  try {
    await openAgentRoute(page, agent);
    await stream.waitForInitialTimeline();
    await agent.client.sendAgentMessage(agent.agentId, "Show the formula.");
    await agent.client.waitForFinish(agent.agentId, 30_000);
    const message = page.getByTestId("assistant-message").last();
    await stream.showThrough("Inline $x^2");
    await expect(message).toContainText("Inline");
    await expect(message.locator("math")).toHaveCount(0);
    await stream.showThrough("Inline $x^2+1$ stays");
    await expect(message.locator("math")).toHaveCount(1);
    stream.release();
    await expect(message.locator("math")).toHaveCount(2);
    await expect(message.locator('math[display="block"]')).toHaveCount(1);
    await expect(message).toContainText("Finished.");
    await page.screenshot({ path: info.outputPath("streamed-math.png") });
    await page.reload();
    await expect(message.locator("math")).toHaveCount(2);
  } finally {
    stream.release();
    await agent.cleanup();
  }
});

test("formats unfinished Markdown while streaming and preserves the completed rendering", async ({
  page,
}, testInfo) => {
  await withStreamingMarkdown(page, testInfo, async (agent) => {
    await requestStreamingMarkdown(agent);
    await expectUnfinishedBold(page);
    await expectUnfinishedLink(page, agent, testInfo);
    await expectFinishedMarkdown(page, agent, testInfo);
    await expectReloadedMarkdown(page);
  });
});

for (const width of [1100, 390]) {
  test(`ACP plugin chunks preserve Markdown and separate turns at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    await withAcpStreamingMarkdown(page, async (agent) => {
      await requestAcpMarkdown(agent);
      await expectAcpMarkdown(page, 1);
      await requestAcpMarkdown(agent);
      await expectAcpMarkdown(page, 2);
      await reloadAcpMarkdown(page, testInfo);
    });
  });
}
