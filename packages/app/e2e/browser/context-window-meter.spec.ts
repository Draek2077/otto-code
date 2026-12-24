// OTTO(usage-popup): click/tap popup and first-load positioning acceptance.
import { WEB_SURFACE_PLANE } from "../../src/lib/web-surface-plane";
import type { Locator, Page } from "@playwright/test";
import { expect, test as base } from "../support/fixtures";
import {
  composerLocator,
  expectComposerVisible,
  submitMessageWithButton,
} from "../support/helpers/composer";
import {
  type AgentUsageScript,
  closeContextWindowPopup,
  contextWindowDetails,
  expectRefreshButtons,
  expiredLogin,
  gate,
  pressContextWindowMeter,
  type MockAgentSession,
  moveOntoContextWindowDetails,
  onPersonalLogin,
  onWorkLogin,
  openAgent,
  qaScreenshot,
  recordContextWindowFrames,
  recordTabSwitchFrames,
  frameShowsUsage,
  refreshUsageCard,
  reloadAgent,
  scriptAgentUsage,
  seedAgentWithContextWindow,
  usageCard,
} from "../support/helpers/context-window";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { claudeAndCodexReports, expectUnpinnableRows } from "../support/helpers/usage-sidebar-item";
import { installLoginUsage } from "../support/helpers/usage-login";
import { installContextUsageDetails, nativeContextUsage } from "../support/helpers/context-usage";
import { installUsageReportsFixture } from "../support/helpers/usage-reports";
import { seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";

const test = base.extend<{ agent: MockAgentSession }>({
  agent: async ({ page: _page }, provide) => {
    const agent = await seedAgentWithContextWindow();
    try {
      await provide(agent);
    } finally {
      await agent.cleanup();
    }
  },
});

async function expectPopupInsideViewport(page: Page) {
  const popup = page.getByTestId("context-window-popup");
  await expect
    .poll(async () => {
      const box = await popup.boundingBox();
      const viewport = page.viewportSize()!;
      return (
        !!box &&
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= viewport.width + 1 &&
        box.y + box.height <= viewport.height + 1
      );
    })
    .toBe(true);
  return popup.boundingBox();
}

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 320, height: 568 },
]) {
  test(`current-request context stays visible without category inspection at ${viewport.width}px`, async ({
    page,
    agent,
  }, info) => {
    await page.setViewportSize(viewport);
    const counts = {
      inputTokens: 28000,
      outputTokens: 4000,
      cachedInputTokens: 27000,
      reasoningOutputTokens: 3000,
    };
    const requests = await installContextUsageDetails(
      page,
      agent.agentId,
      async () => nativeContextUsage,
      false,
      counts,
    );
    await openAgent(page, agent);
    let details = await pressContextWindowMeter(page);
    await expect(details.getByText("Context breakdown", { exact: true })).toBeVisible();
    await expect(details.getByText("Input context", { exact: true }).locator("..")).toContainText(
      "28k",
    );
    await expect(
      details.getByText("Assistant output", { exact: true }).locator(".."),
    ).toContainText("4k");
    await expect(details.getByText("Estimated", { exact: true })).toHaveCount(0);
    await expect(details.getByText("Token usage", { exact: true })).toHaveCount(0);
    await expect(details.getByText("Cached input", { exact: true })).toHaveCount(0);
    await expect(details.getByText("Free space", { exact: true })).toHaveCount(0);
    await expectPopupInsideViewport(page);
    await page.screenshot({ path: info.outputPath("current-request-context.png") });
    expect(requests).toEqual([]);
    await closeContextWindowPopup(page);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expectComposerVisible(page);
    details = await pressContextWindowMeter(page);
    await expect(details.getByText("Input context", { exact: true })).toBeVisible();
    // Later observations replace the partition immediately without an inspection RPC.
    counts.inputTokens = 60000;
    await agent.client.sendAgentMessage(agent.agentId, "emit 64000 byte file agent stream payload");
    await expect(details.getByText("Input context", { exact: true }).locator("..")).toContainText(
      "60k",
    );
    await expect(details.getByText("64k / 128k tokens", { exact: true })).toBeVisible();
    expect(requests).toEqual([]);
  });
}

test("cumulative provider counters cannot become a context breakdown", async ({ page, agent }) => {
  await installContextUsageDetails(page, agent.agentId, async () => nativeContextUsage, false, {
    inputTokens: 500000,
    outputTokens: 40000,
    cachedInputTokens: 400000,
  });
  await openAgent(page, agent);
  const details = await pressContextWindowMeter(page);
  await expect(details.getByText("32k / 128k tokens", { exact: true })).toBeVisible();
  await expect(details.getByText("Input context", { exact: true })).toHaveCount(0);
  await expect(details.getByText("Context breakdown", { exact: true })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 640, height: 480 },
    { width: 320, height: 568 },
  ]) {
    test(`late context breakdown repositions and remains readable at ${viewport.width}x${viewport.height} (${theme})`, async ({
      page,
      agent,
    }, info) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(
        (name) => localStorage.setItem("@otto:app-settings", JSON.stringify({ theme: name })),
        theme,
      );
      const delayed = gate();
      const requests = await installContextUsageDetails(page, agent.agentId, async () => {
        await delayed.promise;
        return nativeContextUsage;
      });
      await openAgent(page, agent);
      const details = await pressContextWindowMeter(page);
      await expect(details.getByText("Loading context details...", { exact: true })).toBeVisible();
      const before = await expectPopupInsideViewport(page);
      await expect(
        details.getByRole("progressbar", { name: "Context window usage" }),
      ).toHaveAttribute("aria-valuenow", "32000");
      await expect.poll(() => requests.length).toBe(1);
      delayed.open();
      const categories = details.getByTestId("context-usage-categories");
      await expect(categories.getByText("Context breakdown", { exact: true })).toBeVisible();
      await expect(categories.getByText("Free space", { exact: true })).toHaveCount(0);
      await expect(categories.getByText("Messages", { exact: true }).locator("..")).toContainText(
        "20k",
      );
      await expect(details.getByText("25% used", { exact: true })).toHaveCount(0);
      const after = await expectPopupInsideViewport(page);
      expect(after!.height).toBeGreaterThan(before!.height);
      expect(after!.y).toBeLessThan(before!.y);
      await page.screenshot({ path: info.outputPath("context-breakdown.png") });
      await expect(details.getByTestId("context-usage-statistics")).toHaveCount(0);
      await expect(details.getByText("Token usage", { exact: true })).toHaveCount(0);
      await details.getByText("MCP tools", { exact: true }).scrollIntoViewIfNeeded();
      await expect(details.getByText("MCP tools", { exact: true })).toBeInViewport();
      await expectPopupInsideViewport(page);
      await page.screenshot({ path: info.outputPath("context-breakdown-ready.png") });
      // Resizing while open must also refresh the viewport constraint and anchor.
      await page.setViewportSize({ width: viewport.width, height: 400 });
      await expectPopupInsideViewport(page);
      await details.getByText("Context breakdown", { exact: true }).scrollIntoViewIfNeeded();
      await expect(details.getByText("Context breakdown", { exact: true })).toBeInViewport();
    });
  }
}

test("context breakdown recovers from failure and keeps missing model limits unknown", async ({
  page,
  agent,
}) => {
  let succeed = false;
  await installContextUsageDetails(page, agent.agentId, async () =>
    succeed
      ? {
          capturedAt: "now",
          usedTokens: 350,
          totalSource: "estimated",
          breakdown: {
            source: "estimated",
            categories: [{ name: "Messages", tokens: 350, kind: "used" }],
          },
        }
      : null,
  );
  await openAgent(page, agent);
  const details = await pressContextWindowMeter(page);
  await expect(details.getByText("Context details unavailable.", { exact: true })).toBeVisible();
  await expect(details.getByRole("progressbar", { name: "Context window usage" })).toHaveAttribute(
    "aria-valuenow",
    "32000",
  );
  succeed = true;
  await details.getByRole("button", { name: "Retry context details", exact: true }).click();
  await expect(details.getByText("350 tokens (estimated)", { exact: true })).toBeVisible();
  await expect(details.getByRole("progressbar")).toHaveCount(0);
  await expect(details.getByText("Free space", { exact: true })).toHaveCount(0);
  await expect(details.getByText("Context details unavailable.", { exact: true })).toHaveCount(0);
  await expectPopupInsideViewport(page);
});

test("context details capability is checked once without sending unsupported requests", async ({
  page,
  agent,
}) => {
  const requests = await installContextUsageDetails(
    page,
    agent.agentId,
    async () => nativeContextUsage,
    false,
  );
  await openAgent(page, agent);
  const details = await pressContextWindowMeter(page);
  await expect(details.getByText("Update host for context details.", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    details.getByText("Provider counters, separate from context size.", { exact: true }),
  ).toHaveCount(0);
  await expect(details.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "32000");
  expect(requests).toEqual([]);
});

// The outer meter owns the accessible usage label; its SVG is decorative.
async function expectDecorativeContextRing(meter: Locator): Promise<void> {
  const ring = meter.locator("svg");
  await expect(ring).toHaveAttribute("aria-hidden", "true");
  await expect(ring).not.toHaveAttribute("accessibilityElementsHidden");
  await expect(ring).not.toHaveAttribute("importantForAccessibility");
}

// Where the progress arc is painted, as its centroid relative to the ring's centre in pixels.
// Reads the rendered pixels, so any rotation that does not reach the screen counts as none.
async function progressArcCentroid(meter: Locator): Promise<{ x: number; y: number }> {
  const ring = meter.locator("svg");
  const progressColor = await ring
    .locator("circle")
    .last()
    .evaluate((circle) => getComputedStyle(circle).stroke);
  const screenshot = await ring.screenshot();
  return ring.evaluate(
    async (_svg, { png, color }) => {
      const image = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${png}`)).blob(),
      );
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      const [r, g, b] = color.match(/\d+/g)!.map(Number);
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
          const i = (y * image.width + x) * 4;
          const distance =
            Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b);
          if (distance < 40) {
            sumX += x;
            sumY += y;
            count += 1;
          }
        }
      }
      if (count === 0) {
        throw new Error(`No pixels painted in the progress colour ${color}`);
      }
      return { x: sumX / count - image.width / 2, y: sumY / count - image.height / 2 };
    },
    { png: screenshot.toString("base64"), color: progressColor },
  );
}

test.describe("context window meter", () => {
  // OTTO(usage-colors): retain the 0.9.35 context-pressure thresholds and semantic hues.
  for (const palette of [
    {
      theme: "light",
      green: "rgb(62, 112, 74)",
      yellow: "rgb(123, 93, 57)",
      red: "rgb(157, 67, 59)",
    },
    {
      theme: "dark",
      green: "rgb(108, 177, 123)",
      yellow: "rgb(192, 150, 100)",
      red: "rgb(216, 132, 123)",
    },
  ]) {
    test(`usage ring changes green, yellow and red at 40% and 60% (${palette.theme})`, async ({
      page,
    }, info) => {
      await page.addInitScript(
        (theme) => localStorage.setItem("@otto:app-settings", JSON.stringify({ theme })),
        palette.theme,
      );
      const session = await seedMockAgentWorkspace({
        repoPrefix: "context-ring-colors-",
        title: "Usage ring colors",
        initialPrompt: "emit 32000 byte file agent stream payload",
      });
      try {
        await openAgentRoute(page, session);
        const meter = page.getByTestId("context-window-meter");
        for (const state of [
          { percentage: 25, color: palette.green },
          { percentage: 39, color: palette.green },
          { percentage: 40, color: palette.yellow },
          { percentage: 59, color: palette.yellow },
          { percentage: 60, color: palette.red },
        ]) {
          if (state.percentage !== 25)
            await session.client.sendAgentMessage(
              session.agentId,
              `emit ${state.percentage * 1280} byte file agent stream payload`,
            );
          await expect(meter).toHaveAccessibleName(`Context window ${state.percentage}% used`);
          await expect(meter.locator("circle").last()).toHaveCSS("stroke", state.color);
          await progressArcCentroid(meter);
          await meter.screenshot({ path: info.outputPath(`usage-${state.percentage}.png`) });
        }
      } finally {
        await session.cleanup();
      }
    });
  }

  test("draws usage clockwise from twelve o'clock", async ({ page }) => {
    test.setTimeout(180_000);
    // 32,000 of the mock's 128,000-token window: a quarter, from twelve to three o'clock.
    const session = await seedMockAgentWorkspace({
      repoPrefix: "context-window-meter-",
      title: "Context window meter e2e",
      initialPrompt: "emit 32000 byte file agent stream payload",
    });
    try {
      await openAgentRoute(page, session);
      await expectComposerVisible(page);
      const meter = page.getByTestId("context-window-meter");
      await expect(meter).toHaveAccessibleName(/25%/, { timeout: 30_000 });

      await expectDecorativeContextRing(meter);
      const centroid = await progressArcCentroid(meter);
      expect(centroid.x).toBeGreaterThan(1);
      expect(centroid.y).toBeLessThan(-1);
    } finally {
      await session.cleanup();
    }
  });
});

const DESKTOP = { width: 1440, height: 900 };
const COMPACT = { width: 390, height: 844 };
const LOGIN_EXPIRED = /^Login expired .*Run claude to refresh it\.$/;

async function expectUsagePopupAnchored(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const [popup, meter] = await Promise.all([
        page.getByTestId("context-window-popup").boundingBox(),
        page.getByTestId("context-window-meter").boundingBox(),
      ]);
      if (!popup || !meter) return Number.POSITIVE_INFINITY;
      // The measured content excludes the surface border; allow its two pixels in the gap.
      return Math.abs(meter.y - popup.y - popup.height - 8);
    })
    .toBeLessThanOrEqual(3);
}

async function expectUsageButtonGeometry(page: Page): Promise<void> {
  const [attachment, meter, model] = await Promise.all([
    page.getByTestId("message-input-attach-button").boundingBox(),
    page.getByTestId("context-window-meter").boundingBox(),
    page.getByTestId("combined-model-selector").boundingBox(),
  ]);
  if (!attachment || !meter || !model) throw new Error("The composer controls must be visible.");
  expect(meter.width).toBeCloseTo(attachment.width, 1);
  expect(meter.height).toBeCloseTo(attachment.height, 1);
  expect(meter.width).toBeCloseTo(meter.height, 1);
  expect(meter.x - attachment.x - attachment.width).toBeCloseTo(model.x - meter.x - meter.width, 1);
  const radius = await page
    .getByTestId("context-window-meter")
    .evaluate((button) => Number.parseFloat(getComputedStyle(button).borderTopLeftRadius));
  expect(radius).toBeGreaterThanOrEqual(meter.width / 2);
}

for (const layout of [
  {
    name: "desktop",
    viewport: DESKTOP,
    open: pressContextWindowMeter,
    close: closeContextWindowPopup,
  },
  {
    name: "compact",
    viewport: COMPACT,
    open: pressContextWindowMeter,
    close: closeContextWindowPopup,
  },
]) {
  test(`keeps the first usage popup anchored as its loading state expands (${layout.name})`, async ({
    page,
    agent,
  }) => {
    test.setTimeout(180_000);
    const source = gate();
    const [claude] = claudeAndCodexReports();
    const report = onPersonalLogin(claude!);
    const usage = await scriptAgentUsage(page);
    usage.answerNext({ stream: [source.promise, report] });
    await page.setViewportSize(layout.viewport);
    await openAgent(page, agent);
    const details = await pressContextWindowMeter(page);
    await expect(details.getByText("Loading usage...", { exact: true })).toBeVisible();
    // Let the opening animation finish while the first answer is still in flight.
    await page.waitForTimeout(250);
    await expectUsagePopupAnchored(page);
    const initial = await page.getByTestId("context-window-popup").boundingBox();
    if (!initial) throw new Error("The loading popup must be visible.");
    source.open();
    await expect(usageCard(details, report.id)).toBeVisible();
    await expect
      .poll(async () => (await page.getByTestId("context-window-popup").boundingBox())?.height ?? 0)
      .toBeGreaterThan(initial.height);
    // Reanimated used to write the loading frame back during delayed animation cleanup.
    await page.waitForTimeout(1000);
    await expectUsagePopupAnchored(page);
    await closeContextWindowPopup(page);

    usage.answerNext([report]);
    await pressContextWindowMeter(page);
    await expect(usageCard(contextWindowDetails(page), report.id)).toBeVisible();
    await expectUsagePopupAnchored(page);
  });

  test(`shows account usage before the first turn (${layout.name})`, async ({ page }) => {
    test.setTimeout(180_000);
    const source = await installLoginUsage({
      status: "available",
      windows: [{ id: "session", label: "Session", usedPct: 31 }],
    });
    try {
      const agent = await seedMockAgentWorkspace({
        repoPrefix: "context-window-empty-",
        title: "Agent before its first turn",
      });
      try {
        await page.setViewportSize(layout.viewport);
        await openAgent(page, agent);
        await expectUsageButtonGeometry(page);

        await test.step("the empty meter opens context details and account usage", async () => {
          const details = await layout.open(page, "Context window: No context data");
          await expect(
            page.getByRole("dialog", { name: "Context window", exact: true }),
          ).toHaveCount(0);
          const [popup, meter] = await Promise.all([
            page.getByTestId("context-window-popup").boundingBox(),
            page.getByTestId("context-window-meter").boundingBox(),
          ]);
          if (!popup || !meter) throw new Error("The usage popup must be anchored to its button.");
          expect(popup.y + popup.height).toBeLessThanOrEqual(meter.y);
          await expect(details.getByText("No context data", { exact: true })).toBeVisible();
          await expect(details.getByText("0% used", { exact: true })).toHaveCount(0);
          await expect(details.getByText(/tokens$/)).toHaveCount(0);
          const account = usageCard(details, "login-journey:account");
          await expect(account.getByText("Session", { exact: true })).toBeVisible();
          await expect(account.getByText("31% used", { exact: true })).toBeVisible();
          await qaScreenshot(page, `context-without-data-${layout.name}`);
          await layout.close(page);
        });

        await test.step("the first context reading replaces the empty state", async () => {
          await submitMessageWithButton(page, "emit 32000 byte file agent stream payload");
          const details = await layout.open(page);
          await expect(
            details.getByRole("progressbar", { name: "Context window usage" }),
          ).toHaveAttribute("aria-valuenow", "32000");
          await expect(details.getByText("32k / 128k tokens", { exact: true })).toBeVisible();
          await expect(details.getByText("No context data", { exact: true })).toHaveCount(0);
          await expect(
            usageCard(details, "login-journey:account").getByText("31% used", { exact: true }),
          ).toBeVisible();
        });
      } finally {
        await agent.cleanup();
      }
    } finally {
      await source.cleanup();
    }
  });
}

type OpenDetails = (page: Page) => Promise<Locator>;
type Shot = (state: string) => Promise<void>;

/** Two reports on the agent's login stream in; the details show each card as it arrives. */
async function expectCardsToStreamIn(
  page: Page,
  usage: AgentUsageScript,
  openDetails: OpenDetails,
  shot: Shot,
): Promise<Locator> {
  const [claude, codex] = claudeAndCodexReports();
  const first = gate();
  const second = gate();
  usage.answerNext({
    stream: [first.promise, onWorkLogin(claude), second.promise, onWorkLogin(codex)],
  });
  const details = await openDetails(page);
  await expect(details.getByText("Loading usage...", { exact: true })).toBeVisible();
  await shot("loading");

  first.open();
  await expect(
    usageCard(details, "claude:work").getByText("work@example.com", { exact: true }),
  ).toBeVisible();
  await expect(details.getByText("Loading usage...", { exact: true })).toHaveCount(0);
  await expect(usageCard(details, "codex:work")).toHaveCount(0);
  await shot("streaming");

  second.open();
  await expect(
    usageCard(details, "codex:work").getByText("Session", { exact: true }),
  ).toBeVisible();
  // Only the agent's login, never the host's default one, and no pins.
  await expect(details.getByText("dev@example.com", { exact: true })).toHaveCount(0);
  await expectUnpinnableRows(details);
  return details;
}

async function expectFailedRequestSentence(
  page: Page,
  usage: AgentUsageScript,
  openDetails: OpenDetails,
  shot: Shot,
): Promise<void> {
  usage.answerNext({ error: "Unknown agent" });
  await reloadAgent(page);
  const details = await openDetails(page);
  await expect(
    details.getByText("Unable to load usage: Unknown agent", { exact: true }),
  ).toBeVisible();
  await shot("error");
}

async function expectOnlyContextWindowWithoutUsage(
  page: Page,
  usage: AgentUsageScript,
  openDetails: OpenDetails,
  shot: Shot,
): Promise<void> {
  usage.stopReportingUsage();
  await reloadAgent(page);
  const details = await openDetails(page);
  await expect(details.getByRole("progressbar", { name: "Context window usage" })).toHaveAttribute(
    "aria-valuenow",
    "32000",
  );
  await expect(details.getByText("Loading usage...", { exact: true })).toHaveCount(0);
  await expect(details.getByText("work@example.com", { exact: true })).toHaveCount(0);
  await shot("unsupported");
}

for (const theme of ["light", "dark"] as const) {
  test(`the context window popup shows the agent's usage (${theme})`, async ({ page, agent }) => {
    test.setTimeout(240_000);
    const [claude] = claudeAndCodexReports();
    const usage = await scriptAgentUsage(page);
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize(DESKTOP);
    await openAgent(page, agent);
    const shot: Shot = (state) => qaScreenshot(page, `popup-desktop-${theme}-${state}`);

    await test.step("reports stream in one card at a time, each with Refresh", async () => {
      const card = await expectCardsToStreamIn(page, usage, pressContextWindowMeter, shot);
      await expectRefreshButtons(card, 2);
      await shot("ready");
      expect(usage.agentRequests()).toEqual([agent.agentId]);
    });

    await test.step("the popup stays open while the pointer moves onto it or away", async () => {
      const card = contextWindowDetails(page);
      await moveOntoContextWindowDetails(page, card);
      await page.waitForTimeout(300);
      await expect(card).toBeVisible();
      await page.mouse.move(0, 0);
      await expect(card).toBeVisible();
    });

    await test.step("Refresh keeps the card open and replaces it with the new report", async () => {
      const refreshed = gate();
      usage.answerNext({ stream: [refreshed.promise, expiredLogin(onWorkLogin(claude))] });
      const card = contextWindowDetails(page);
      await refreshUsageCard(card, "Claude");
      await expect(card.getByRole("button", { name: "Refresh Claude" })).toBeDisabled();
      // Past the card's close grace, with the pointer still on the card.
      await page.waitForTimeout(500);
      await expect(card).toBeVisible();
      refreshed.open();
      await expect(card.getByText(LOGIN_EXPIRED)).toBeVisible();
      expect(usage.refreshedAgents()).toEqual([agent.agentId]);
    });

    await test.step("after a resume under another login, only that login shows", async () => {
      // Refresh can retain focus; return to the composer before testing pointer dismissal.
      await composerLocator(page).focus();
      // Closed while the old login's report is still on its way.
      await closeContextWindowPopup(page);
      const slowSource = gate();
      usage.answerNext({ stream: [slowSource.promise, onWorkLogin(claude!)] });
      const closedEarly = await pressContextWindowMeter(page);
      // OTTO(usage-popup): this reopen still belongs to the work login. Keep
      // its cached report visible until the outstanding request is abandoned.
      await expect.poll(() => usage.agentRequests()).toHaveLength(3);
      await expect(usageCard(closedEarly, "claude:work").getByText(LOGIN_EXPIRED)).toBeVisible();
      await expect(closedEarly.getByText("Loading usage...", { exact: true })).toHaveCount(0);
      await closeContextWindowPopup(page);

      await usage.resumeAgent(agent);
      const resumed = gate();
      const finished = gate();
      usage.answerNext({
        stream: [resumed.promise, onPersonalLogin(claude), finished.promise],
      });
      const card = await pressContextWindowMeter(page);
      await expect(card.getByText("Loading usage...", { exact: true })).toBeVisible();
      await expect(card.getByText("work@example.com", { exact: true })).toHaveCount(0);

      // The old login's report lands during the new request, before the new login's.
      slowSource.open();
      resumed.open();
      await expect(
        usageCard(card, "claude:personal").getByText("personal@example.com", { exact: true }),
      ).toBeVisible();
      await expect(card.getByText("work@example.com", { exact: true })).toHaveCount(0);
      finished.open();
    });

    await test.step("a report with a problem shows it on the card", async () => {
      usage.answerNext([expiredLogin(onWorkLogin(claude))]);
      await reloadAgent(page);
      const card = await pressContextWindowMeter(page);
      await expect(card.getByText(LOGIN_EXPIRED)).toBeVisible();
      await shot("problem");
    });

    await test.step("a failed request says so in a sentence", async () => {
      await expectFailedRequestSentence(page, usage, pressContextWindowMeter, shot);
    });

    await test.step("a host without usage reports shows only the context window", async () => {
      await expectOnlyContextWindowWithoutUsage(page, usage, pressContextWindowMeter, shot);
      // One request per open that had usage; this one sends none.
      expect(usage.agentRequests()).toHaveLength(6);
    });
  });

  test(`the compact context window popup shows the agent's usage and refreshes it (${theme})`, async ({
    page,
    agent,
  }) => {
    test.setTimeout(240_000);
    const [claude] = claudeAndCodexReports();
    const usage = await scriptAgentUsage(page);
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize(COMPACT);
    await openAgent(page, agent);
    const shot: Shot = (state) => qaScreenshot(page, `popup-compact-${theme}-${state}`);

    await test.step("reports stream in one card at a time, each with Refresh", async () => {
      const sheet = await expectCardsToStreamIn(page, usage, pressContextWindowMeter, shot);
      await expectRefreshButtons(sheet, 2);
      // Without hover, each card prints its freshness instead of a Refresh tooltip.
      await expect(sheet.getByText("Updated just now", { exact: true })).toHaveCount(2);
      await shot("ready");
      expect(usage.agentRequests()).toEqual([agent.agentId]);
    });

    await test.step("Refresh replaces the card with the source's new report", async () => {
      usage.answerNext([expiredLogin(onWorkLogin(claude))]);
      const sheet = contextWindowDetails(page);
      await refreshUsageCard(sheet, "Claude");
      await expect(sheet.getByText(LOGIN_EXPIRED)).toBeVisible();
      expect(usage.refreshedAgents()).toEqual([agent.agentId]);
      await shot("problem");
    });

    await test.step("Tapping outside dismisses the popup", async () => {
      await closeContextWindowPopup(page);
    });

    await test.step("a failed request says so in a sentence", async () => {
      await expectFailedRequestSentence(page, usage, pressContextWindowMeter, shot);
    });

    await test.step("a host without usage reports shows only the context window", async () => {
      await expectOnlyContextWindowWithoutUsage(page, usage, pressContextWindowMeter, shot);
      expect(usage.agentRequests()).toHaveLength(3);
    });
  });
}

test("an open with loaded usage paints it in its first frame and never moves", async ({
  page,
  agent,
}) => {
  const [claude] = claudeAndCodexReports();
  const usage = await scriptAgentUsage(page);
  await page.setViewportSize(DESKTOP);
  await openAgent(page, agent);
  usage.answerNext([onWorkLogin(claude)]);
  const loaded = await pressContextWindowMeter(page);
  await expect(usageCard(loaded, "claude:work")).toBeVisible();
  await closeContextWindowPopup(page);

  // The reopen's own request stays unanswered until the card has been on screen a while.
  const refetch = gate();
  usage.answerNext({ stream: [refetch.promise, onWorkLogin(claude)] });
  const recording = await recordContextWindowFrames(page);
  const reopened = await pressContextWindowMeter(page);
  await page.waitForTimeout(300);
  refetch.open();
  await page.waitForTimeout(300);
  await expect(usageCard(reopened, "claude:work")).toBeVisible();
  const frames = (await recording.stop()).filter((frame) => frame.mounted);
  await closeContextWindowPopup(page);

  expect(frames.filter((frame) => frame.loading)).toEqual([]);
  expect(frames.filter((frame) => frame.usageCards !== 1)).toEqual([]);
  expect(new Set(frames.map((frame) => frame.bottom)).size).toBe(1);
});

test("usage arriving after the card opens never moves its bottom edge", async ({ page, agent }) => {
  const [claude] = claudeAndCodexReports();
  const usage = await scriptAgentUsage(page);
  await page.setViewportSize(DESKTOP);
  await openAgent(page, agent);

  const arrival = gate();
  usage.answerNext({ stream: [arrival.promise, onWorkLogin(claude)] });
  const recording = await recordContextWindowFrames(page);
  const card = await pressContextWindowMeter(page);
  await expect(card.getByText("Loading usage...", { exact: true })).toBeVisible();
  // OTTO(usage-popup): a visible label can precede the recorder's first paint.
  // Keep the response gated until the loading position has actually been sampled.
  await recording.waitForLoadingFrame();
  arrival.open();
  await expect(usageCard(card, "claude:work")).toBeVisible();
  await page.waitForTimeout(300);
  const frames = (await recording.stop()).filter((frame) => frame.mounted);
  await closeContextWindowPopup(page);

  expect(frames.some((frame) => frame.loading)).toBe(true);
  expect(frames.at(-1)?.usageCards).toBe(1);
  expect(new Set(frames.map((frame) => frame.bottom)).size).toBe(1);
});

test("context popup supports keyboard activation, Escape and viewport repositioning", async ({
  page,
  agent,
}) => {
  const usage = await scriptAgentUsage(page);
  await page.setViewportSize(DESKTOP);
  await openAgent(page, agent);
  await submitMessageWithButton(page, "withhold synthetic user message until interrupted");
  const stop = page.getByRole("button", { name: /stop|cancel/i }).first();
  await expect(stop).toBeVisible();
  const [claude] = claudeAndCodexReports();
  usage.answerNext([onPersonalLogin(claude)]);
  const meter = page.getByTestId("context-window-meter");
  const trigger = page.getByRole("button", {
    name: (await meter.getAttribute("aria-label"))!,
    exact: true,
  });
  await expect(trigger).toHaveAttribute("tabindex", "0");
  await trigger.focus();
  const details = contextWindowDetails(page);
  await expect(details).toHaveCount(0);
  await trigger.press("Enter");
  await expect(details).toBeVisible();
  await expect(details.getByRole("button", { name: "Refresh Claude", exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Refresh Claude", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
  await expect(stop).toBeVisible();
  await expect(trigger).toBeFocused();
  for (const key of ["Enter", " "]) {
    usage.answerNext([onPersonalLogin(claude)]);
    await trigger.press(key);
    await expect(details).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
    await expect(stop).toBeVisible();
    await expect(trigger).toBeFocused();
  }
  usage.answerNext([onPersonalLogin(claude!)]);
  await trigger.press("Enter");
  await expect(details).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 850 });
  await expect(details).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
});

test("context details stay open while the chat streams", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(DESKTOP);
  const session = await seedMockAgentWorkspace({
    repoPrefix: "context-window-streaming-",
    title: "Context details while streaming",
    model: "ten-second-stream",
  });
  try {
    await openAgentRoute(page, session);
    await expectComposerVisible(page);
    await submitMessageWithButton(page, "Stream while the context details are open.");
    const stop = page.getByRole("button", { name: /stop|cancel/i }).first();
    await expect(stop).toBeVisible();
    const details = await pressContextWindowMeter(page, /^Context window/);
    await expect(stop).toBeVisible();
    await qaScreenshot(page, "context-details-while-streaming");

    await expect(stop).toHaveCount(0, { timeout: 30_000 });
    await expect(details).toBeVisible();
    await qaScreenshot(page, "context-details-after-streaming");
  } finally {
    await session.cleanup();
  }
});

test("hover shows only the usage tooltip and preserves composer focus", async ({ page, agent }) => {
  const usage = await scriptAgentUsage(page);
  await page.setViewportSize(DESKTOP);
  await openAgent(page, agent);
  const input = composerLocator(page);
  await input.focus();
  await page.getByTestId("context-window-meter").hover();
  await expect(page.getByText("Context window", { exact: true })).toBeVisible();
  await expect(contextWindowDetails(page)).toHaveCount(0);
  expect(usage.agentRequests()).toEqual([]);
  await expect(input).toBeFocused();
  await page.mouse.move(0, 0);
  await expect(input).toBeFocused();
});

test("Find remains available after dismissing context details", async ({ page, agent }) => {
  const usage = await scriptAgentUsage(page);
  await page.setViewportSize(DESKTOP);
  await openAgent(page, agent);
  const [claude] = claudeAndCodexReports();
  usage.answerNext([onPersonalLogin(claude)]);
  const meter = page.getByTestId("context-window-meter");
  const trigger = page.getByRole("button", {
    name: (await meter.getAttribute("aria-label"))!,
    exact: true,
  });
  await trigger.focus();
  await trigger.press("Enter");
  await expect(contextWindowDetails(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(contextWindowDetails(page)).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.getByRole("textbox", { name: "Find in pane", exact: true })).toBeFocused();
});

async function expectContextReading(card: Locator, reading: string): Promise<void> {
  const progress = card.getByRole("progressbar", { name: "Context window usage", exact: true });
  await expect(progress).toHaveCount(1);
  await expect(progress).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuetext", reading);
}

test("switching agent tabs closes an open context window popup", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize(DESKTOP);
  const first = await seedMockAgentWorkspace({
    repoPrefix: "context-window-tabs-",
    title: "First agent",
    initialPrompt: "emit 32000 byte file agent stream payload",
  });
  try {
    const second = await first.client.createAgent({
      provider: "mock",
      cwd: first.cwd,
      workspaceId: first.workspaceId,
      title: "Second agent",
      modeId: "load-test",
      model: "e2e-fast-stream",
      initialPrompt: "emit 64000 byte file agent stream payload",
    });
    await openAgent(page, first);
    const firstTabTestId = `workspace-tab-agent_${first.agentId}`;
    const secondTabTestId = `workspace-tab-agent_${second.id}`;
    const firstTab = page.getByTestId(firstTabTestId).first();
    const secondTab = page.getByTestId(secondTabTestId).first();
    await expect(firstTab).toHaveAttribute("aria-selected", "true");
    await expect(secondTab).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Context window 25% used", exact: true }),
    ).toBeVisible({ timeout: 30_000 });

    // Warm the second tab so both agent chats remain mounted in the retained tab deck.
    await page.keyboard.press("Alt+Shift+BracketRight");
    await expect(secondTab).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("button", { name: "Context window 50% used", exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await page.keyboard.press("Alt+Shift+BracketLeft");
    await expect(firstTab).toHaveAttribute("aria-selected", "true");

    await test.step("switching away while pointing at the open card closes it before the next tab paints", async () => {
      const recording = await recordTabSwitchFrames(page, { firstTabTestId, secondTabTestId });
      const firstCard = await pressContextWindowMeter(page, "Context window 25% used");
      await expectContextReading(firstCard, "25% used");
      await moveOntoContextWindowDetails(page, firstCard);
      await recording.waitForUsage("first", "25% used");

      await page.keyboard.press("Alt+Shift+BracketRight");
      await expect(secondTab).toHaveAttribute("aria-selected", "true");
      await expect(contextWindowDetails(page)).toHaveCount(0);

      const secondCard = await pressContextWindowMeter(page, "Context window 50% used");
      await expect(contextWindowDetails(page)).toHaveCount(1);
      await expectContextReading(secondCard, "50% used");
      await recording.waitForUsage("second", "50% used");
      await qaScreenshot(page, "hover-card-switched-tabs");
      const frames = await recording.stop();

      expect(frames.some((frame) => frameShowsUsage(frame, "first", "25% used"))).toBe(true);
      expect(frames.some((frame) => frameShowsUsage(frame, "second", "50% used"))).toBe(true);
      expect(frames.filter((frame) => frame.cards.length > 1)).toEqual([]);
      expect(frames.filter((frame) => frameShowsUsage(frame, "second", "25% used"))).toEqual([]);
      await closeContextWindowPopup(page);
    });

    await test.step("switching tabs under the pointer closes the old card until the next press", async () => {
      await page.keyboard.press("Alt+Shift+BracketLeft");
      await expect(firstTab).toHaveAttribute("aria-selected", "true");
      const recording = await recordTabSwitchFrames(page, { firstTabTestId, secondTabTestId });
      const firstCard = await pressContextWindowMeter(page, "Context window 25% used");
      await expectContextReading(firstCard, "25% used");
      await recording.waitForUsage("first", "25% used");

      await page.keyboard.press("Alt+Shift+BracketRight");
      await expect(secondTab).toHaveAttribute("aria-selected", "true");
      await expect(contextWindowDetails(page)).toHaveCount(0);
      const secondCard = await pressContextWindowMeter(page, "Context window 50% used");
      await expect(contextWindowDetails(page)).toHaveCount(1);
      await expectContextReading(secondCard, "50% used");
      await recording.waitForUsage("second", "50% used");
      const frames = await recording.stop();
      await closeContextWindowPopup(page);

      expect(frames.some((frame) => frameShowsUsage(frame, "first", "25% used"))).toBe(true);
      expect(frames.some((frame) => frameShowsUsage(frame, "second", "50% used"))).toBe(true);
      expect(frames.filter((frame) => frame.cards.length > 1)).toEqual([]);
      expect(frames.filter((frame) => frameShowsUsage(frame, "second", "25% used"))).toEqual([]);
    });

    await test.step("keyboard-focused details close on tab switch, stay closed on return, and reopen with Enter", async () => {
      await page.keyboard.press("Alt+Shift+BracketLeft");
      await expect(firstTab).toHaveAttribute("aria-selected", "true");
      const firstTrigger = page.getByRole("button", {
        name: "Context window 25% used",
        exact: true,
      });
      await firstTrigger.focus();
      await expect(contextWindowDetails(page)).toHaveCount(0);
      await firstTrigger.press("Enter");
      await expectContextReading(contextWindowDetails(page), "25% used");

      await page.keyboard.press("Alt+Shift+BracketRight");
      await expect(secondTab).toHaveAttribute("aria-selected", "true");
      await expect(contextWindowDetails(page)).toHaveCount(0);

      await page.keyboard.press("Alt+Shift+BracketLeft");
      await expect(firstTab).toHaveAttribute("aria-selected", "true");
      await expect(contextWindowDetails(page)).toHaveCount(0);

      await firstTrigger.focus();
      await expect(contextWindowDetails(page)).toHaveCount(0);
      await firstTrigger.press("Enter");
      await expect(contextWindowDetails(page)).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(contextWindowDetails(page)).toHaveCount(0);
      await expect(firstTrigger).toBeFocused();

      await firstTrigger.press("Enter");
      await expect(contextWindowDetails(page)).toHaveCount(1);
      await expectContextReading(contextWindowDetails(page), "25% used");
      await page.keyboard.press("Escape");
      await expect(contextWindowDetails(page)).toHaveCount(0);
      await expect(firstTrigger).toBeFocused();
    });
  } finally {
    await first.cleanup();
  }
});

test("switching agent tabs during dismissal closes the popup and keeps it closed on return", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize(DESKTOP);
  await page.clock.install({ time: Date.now() });
  const first = await seedMockAgentWorkspace({
    repoPrefix: "context-window-grace-",
    title: "First agent",
    initialPrompt: "emit 32000 byte file agent stream payload",
  });
  try {
    const second = await first.client.createAgent({
      provider: "mock",
      cwd: first.cwd,
      workspaceId: first.workspaceId,
      title: "Second agent",
      modeId: "load-test",
      model: "e2e-fast-stream",
      initialPrompt: "emit 64000 byte file agent stream payload",
    });
    await openAgent(page, first);
    const firstTab = page.getByTestId(`workspace-tab-agent_${first.agentId}`).first();
    const secondTab = page.getByTestId(`workspace-tab-agent_${second.id}`).first();
    await expect(firstTab).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Alt+Shift+BracketRight");
    await expect(secondTab).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("button", { name: "Context window 50% used", exact: true }),
    ).toBeVisible({ timeout: 30_000 });

    const secondCard = await pressContextWindowMeter(page, "Context window 50% used");
    await expectContextReading(secondCard, "50% used");

    // The installed clock advances between protocol calls; pause well ahead of round-trip latency.
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 60_000);
    await page.mouse.move(0, 0);
    await page.clock.runFor(50);
    await expect(contextWindowDetails(page)).toHaveCount(1);

    await page.keyboard.press("Alt+Shift+BracketLeft");
    await expect(firstTab).toHaveAttribute("aria-selected", "true");
    await expect(contextWindowDetails(page)).toHaveCount(0);

    await page.clock.runFor(150);
    await expect(contextWindowDetails(page)).toHaveCount(0);

    await page.keyboard.press("Alt+Shift+BracketRight");
    await expect(secondTab).toHaveAttribute("aria-selected", "true");
    await expect(contextWindowDetails(page)).toHaveCount(0);
  } finally {
    await first.cleanup();
  }
});

/**
 * Presents desktop browser surfaces the way the Electron app does: a body-level host on the
 * browser plane, painted above app content, with one surface per presented browser pane.
 */
async function presentBrowserSurfaces(
  page: Page,
  surfaces: { left: number; right: number }[],
): Promise<void> {
  await page.evaluate(
    ({ bounds, browserPlane }) => {
      const host = document.createElement("div");
      host.id = "paseo-browser-resident-webviews";
      Object.assign(host.style, {
        position: "fixed",
        inset: "0",
        zIndex: String(browserPlane),
        pointerEvents: "none",
      });
      bounds.forEach(({ left, right }, index) => {
        const surface = document.createElement("div");
        surface.setAttribute("data-paseo-browser-surface", `fixture-browser-${index}`);
        surface.setAttribute("aria-hidden", "false");
        Object.assign(surface.style, {
          position: "fixed",
          left: `${left}px`,
          top: "0",
          width: `${right - left}px`,
          height: "100vh",
          background: "rgb(128, 128, 128)",
          pointerEvents: "auto",
        });
        host.appendChild(surface);
      });
      document.body.appendChild(host);
    },
    { bounds: surfaces, browserPlane: WEB_SURFACE_PLANE.browser },
  );
}

/** Opens the agent with a usage report, so the details card takes its full usage width. */
async function openAgentWithUsage(page: Page, agent: MockAgentSession) {
  const [claude] = claudeAndCodexReports();
  await installUsageReportsFixture(page, {
    lists: [[onPersonalLogin(claude)]],
  });
  await page.setViewportSize(DESKTOP);
  await openAgent(page, agent);
}

async function elementBox(element: Locator) {
  const box = await element.boundingBox();
  if (!box) throw new Error("Expected an element on screen.");
  return box;
}

async function presentBrowsersAroundTrigger(page: Page, trigger: Locator) {
  await expect(trigger).toBeVisible();
  const bounds = await elementBox(trigger);
  // Keep the hover point exposed even for Turn stats, which aligns to the trigger's start.
  const center = bounds.x + bounds.width / 2;
  const left = Math.floor(center - 5);
  const right = Math.ceil(center + 80);
  await presentBrowserSurfaces(page, [
    { left: 0, right: left },
    { left: right, right: DESKTOP.width },
  ]);
  return { left, right };
}

async function expectCardAboveBrowsers(card: Locator, gap: { left: number; right: number }) {
  await expect
    .poll(() =>
      card.evaluate((element, bounds) => {
        const box = element.getBoundingClientRect();
        const y = box.top + box.height / 2;
        return (
          box.left + 2 < bounds.left &&
          box.right - 2 > bounds.right &&
          [box.left + 2, box.right - 2].every((x) =>
            element.contains(document.elementFromPoint(x, y)),
          )
        );
      }, gap),
    )
    .toBe(true);
  await card.hover();
  await expect(card).toBeVisible();
}

test("context details paint above two browser panes", async ({ page, agent }) => {
  await openAgentWithUsage(page, agent);
  const gap = await presentBrowsersAroundTrigger(
    page,
    page.getByRole("button", { name: /^Context window \d+% used$/ }),
  );
  const details = await pressContextWindowMeter(page);
  await expectCardAboveBrowsers(details, gap);
  await details.getByRole("button", { name: "Refresh Claude" }).hover();
  await expect(details).toBeVisible();
});

test("turn stats paint above two browser panes", async ({ page }) => {
  const session = await seedMockAgentWorkspace({
    repoPrefix: "turn-stats-between-browsers-",
    title: "Turn stats beside browsers",
    initialPrompt: "emit 4 tool agent stream updates",
  });
  try {
    await session.client.waitForFinish(session.agentId, 15_000);
    await page.setViewportSize(DESKTOP);
    await openAgent(page, session);

    const trigger = page.getByRole("button", { name: "Turn stats" }).last();
    const gap = await presentBrowsersAroundTrigger(page, trigger);
    await trigger.hover();
    const card = page.getByRole("dialog", { name: "Turn stats" });
    await expect(card).toBeVisible();
    await expectCardAboveBrowsers(card, gap);
  } finally {
    await session.cleanup();
  }
});

async function switchWorkspaceBesideBrowser(page: Page, workspaceId: string): Promise<void> {
  const workspaceKey = `${getServerId()}:${workspaceId}`;
  const row = page.getByTestId(`sidebar-workspace-row-${workspaceKey}`);
  const box = await elementBox(row);
  await presentBrowserSurfaces(page, [{ left: box.x + box.width + 4, right: DESKTOP.width }]);
  await row.hover();
  await expect(page.getByRole("menu", { name: "Workspace scripts" })).toBeVisible();
  await row.click({ timeout: 5000 });
  await expect(page.getByTestId(`workspace-deck-entry-${workspaceKey}`)).toBeVisible();
}

test("a workspace row stays clickable beside a desktop browser pane", async ({ page, agent }) => {
  const target = await seedWorkspace({
    repoPrefix: "workspace-beside-browser-",
  });
  try {
    await page.setViewportSize(DESKTOP);
    await openAgent(page, agent);
    await switchWorkspaceBesideBrowser(page, target.workspaceId);
  } finally {
    await target.cleanup();
  }
});
