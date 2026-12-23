import type { Locator } from "@playwright/test";
import sharp from "sharp";
import { test, expect } from "../support/fixtures";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { dragVisualizerPip } from "../support/helpers/otto-visualizer";
import { VISUALIZER_HTML } from "../../src/otto/visualizer/visualizer-bundle.gen";
import { prepareVisualizerHtml } from "../../src/otto/visualizer/transport";
import { visualizerFrame, type VisualizerCommand } from "@getpaseo/visualizer/contracts";

test.use({ e2eDaemonConfig: { pluginsEnabled: true } });

for (const placement of ["tab", "pip", "background"]) {
  test(`header Visualizer toggle opens and closes the saved ${placement} placement`, async ({
    page,
  }, info) => {
    await page.addInitScript(
      (surface) =>
        localStorage.setItem(
          "@otto:app-settings",
          JSON.stringify({
            visualizerSurface: surface,
            visualizerSoundMuted: true,
            visualizerPipY: 0.5,
          }),
        ),
      placement,
    );
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "visualizer-header-",
      title: "Header toggle",
    });
    try {
      await openAgentRoute(page, agent);
      const button = page.getByTestId("workspace-visualizer-button");
      await expect(button).toHaveAttribute("aria-pressed", "false");
      await expect(button.locator("svg")).toHaveCount(2);
      await page.evaluate(() => {
        const write = Storage.prototype.setItem;
        let reject = true;
        Storage.prototype.setItem = function (key, value) {
          if (key === "@otto:app-settings" && reject) {
            reject = false;
            throw new Error("Settings could not be saved. Try again.");
          }
          return write.call(this, key, value);
        };
      });
      await button.click();
      await expect(
        page.getByText("Settings could not be saved. Try again.", { exact: true }),
      ).toBeVisible();
      await expect(button).toHaveAttribute("aria-pressed", "false");
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect(button.locator("svg")).toHaveCount(1);
      await expect(page.locator('iframe[title="Visualizer"]')).toBeVisible();
      await page.screenshot({ path: info.outputPath(`header-${placement}.png`) });
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "false");
      await expect(button.locator("svg")).toHaveCount(2);
      await expect(page.locator('iframe[title="Visualizer"]')).toHaveCount(0);
      expect(
        await page.evaluate(
          () => JSON.parse(localStorage.getItem("@otto:app-settings")!).visualizerSurface,
        ),
      ).toBe(placement);
    } finally {
      await agent.cleanup();
    }
  });
}

// OTTO(visualizer-audio): real Web Audio must hear calls completed between UI frames.
for (const failed of [false, true]) {
  test(`fast tool ${failed ? "failures" : "completions"} play graph effects`, async ({ page }) => {
    const channel = "tool-audio-regression";
    await page.evaluate(() => {
      const stats = { started: 0, ended: 0 };
      Reflect.set(window, "__ottoAudioProbe", stats);
      const create = AudioContext.prototype.createOscillator;
      AudioContext.prototype.createOscillator = function () {
        const oscillator = create.call(this);
        const start = oscillator.start.bind(oscillator);
        oscillator.start = (when) => {
          stats.started++;
          start(when);
        };
        oscillator.addEventListener("ended", () => stats.ended++);
        return oscillator;
      };
    });
    await page.setContent(prepareVisualizerHtml(VISUALIZER_HTML, channel, 1));
    await expect
      .poll(() => page.evaluate(() => Reflect.get(window, "__OTTO_VISUALIZER_READY__")))
      .toBe(true);
    await page.mouse.click(1, 1);
    const send = async (commands: VisualizerCommand[]) => {
      const frames = commands.map((command) => JSON.stringify(visualizerFrame(channel, command)));
      await page.evaluate((messages) => {
        for (const message of messages) window.postMessage(message, "*");
      }, frames);
    };
    await send([
      { type: "config", config: { soundVolume: 0.5, showMockData: false, paused: false } },
      {
        type: "session-list",
        sessions: [
          {
            id: "audio-chat",
            label: "Audio",
            status: "active",
            startTime: 1000,
            lastActivityTime: 1000,
          },
        ],
      },
      {
        type: "agent-event-batch",
        hydrate: false,
        events: [
          {
            time: 0,
            sessionId: "audio-chat",
            type: "agent_spawn",
            payload: { name: "audio-chat", isMain: true, task: "Audio" },
          },
        ],
      },
    ]);
    const counts = () => page.evaluate(() => Reflect.get(window, "__ottoAudioProbe"));
    // Let the real spawn notes end before checking the next sound. This also
    // leaves the simulation's 250 ms UI throttle window before the tool batch.
    await expect.poll(counts).toEqual({ started: 2, ended: 2 });
    await send([
      {
        type: "agent-event-batch",
        hydrate: false,
        events: [
          {
            time: 1,
            sessionId: "audio-chat",
            type: "tool_call_start",
            payload: { agent: "audio-chat", tool: "Bash", callId: "fast", args: "echo fast" },
          },
          {
            time: 1,
            sessionId: "audio-chat",
            type: "tool_call_end",
            payload: {
              agent: "audio-chat",
              tool: "Bash",
              callId: "fast",
              result: failed ? "failed" : "done",
              isError: failed,
            },
          },
        ],
      },
    ]);
    await expect.poll(counts).toEqual({ started: 3, ended: 3 });
  });
}

for (const theme of ["ghostty", "daylight"]) {
  test(`chat and composer gutters match in normal, hover and hidden Visualizer states (${theme})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.addInitScript(
      (themeValue) =>
        localStorage.setItem(
          "@otto:app-settings",
          JSON.stringify({
            theme: themeValue,
            visualizerSurface: "background",
            visualizerBackgroundOpen: true,
            visualizerRenderStars: false,
            visualizerRenderBackdrop: false,
            visualizerRenderBloom: false,
          }),
        ),
      theme,
    );
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "visualizer-background-color-",
      title: "Background colors",
      initialPrompt: "Hello",
    });
    try {
      await openAgentRoute(page, agent);
      const surface = page.getByTestId("chat-visualizer-surface").filter({ visible: true });
      const viewport = page.getByTestId("chat-visualizer-viewport").filter({ visible: true });
      const foreground = viewport.locator(":scope > div").nth(1);
      await expect(page.locator('iframe[title="Visualizer"]')).toBeVisible();
      const frame = page
        .frameLocator('iframe[title="Visualizer"]')
        .frameLocator('iframe[title="Visualizer content"]');
      await expect(frame.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
      const bounds = await viewport.boundingBox();
      if (!bounds) throw new Error("Conversation viewport must be visible");
      const compareGutters = async (state: string) => {
        const box = await surface.boundingBox();
        if (!box) throw new Error("Chat surface must be visible");
        const screenshot = await surface.screenshot({
          path: info.outputPath(`background-${state}.png`),
          scale: "css",
        });
        const sampleColor = async (top: number) => [
          ...(await sharp(screenshot)
            // The default vertical rail narrows the composer gutter to 22px.
            // Sample inside the gutter, outside both the card and its shadow.
            .extract({ left: 4, top, width: 8, height: 8 })
            .resize(1, 1)
            .removeAlpha()
            .raw()
            .toBuffer()),
        ];
        const chatColor = await sampleColor(Math.round(box.height / 2));
        const composerColor = await sampleColor(Math.round(box.height - 24));
        // The iframe foreground and host fill can round an 8-bit composite by
        // one channel level. A different base color or missing tint exceeds it.
        const difference = composerColor.map((channel, index) =>
          Math.abs(channel - chatColor[index]!),
        );
        expect(
          Math.max(...difference),
          `${state}: composer ${composerColor} must match chat ${chatColor}`,
        ).toBeLessThanOrEqual(1);
      };
      await page.mouse.move(10, 10);
      await expect(foreground).toHaveCSS("opacity", "0.8");
      await compareGutters("normal");
      await page.mouse.move(bounds.x + 24, bounds.y + bounds.height - 24);
      await expect(foreground).toHaveCSS("opacity", "0.25");
      await compareGutters("hover");
      await page.getByRole("button", { name: "Show Visualizer only", exact: true }).click();
      await expect(foreground).toHaveCSS("opacity", "0");
      await compareGutters("hidden");
    } finally {
      await agent.client.archiveAgent(agent.agentId).catch(() => undefined);
      await agent.cleanup();
    }
  });
}

test("idle open chats survive repeated selection before their first draw", async ({ page }) => {
  const channel = "idle-queue-regression";
  await page.setContent(prepareVisualizerHtml(VISUALIZER_HTML, channel, 1));
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "__OTTO_VISUALIZER_READY__")))
    .toBe(true);
  await page.evaluate(() => {
    Reflect.set(window, "__ottoVisualizerPost", (raw: string) => {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== "object") return;
      const message: unknown = Reflect.get(value, "message");
      if (
        message &&
        typeof message === "object" &&
        Reflect.get(message, "type") === "session-state"
      )
        Reflect.set(window, "__selectedVisualizerSession", Reflect.get(message, "selectedId"));
    });
  });
  const send = async (commands: VisualizerCommand[]) => {
    const frames = commands.map((command) => JSON.stringify(visualizerFrame(channel, command)));
    await page.evaluate((messages) => {
      for (const message of messages) window.postMessage(message, "*");
    }, frames);
  };
  await send([
    { type: "config", config: { paused: true, showMockData: false, soundVolume: 0 } },
    {
      type: "session-list",
      sessions: [
        {
          id: "idle-chat",
          label: "Open idle chat",
          status: "active",
          startTime: 1000,
          lastActivityTime: 1000,
        },
      ],
    },
    {
      type: "agent-event-batch",
      hydrate: true,
      events: [
        {
          sessionId: "idle-chat",
          time: 0,
          type: "agent_spawn",
          payload: { name: "idle-chat", isMain: true, task: "Open idle chat" },
        },
        {
          sessionId: "idle-chat",
          time: 0,
          type: "agent_idle",
          payload: { name: "idle-chat", resting: true },
        },
      ],
    },
  ]);
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "__selectedVisualizerSession")))
    .toBe("idle-chat");
  await send([
    { type: "select-session", sessionId: "idle-chat" },
    { type: "config", config: { paused: false } },
  ]);
  await expect(page.getByText("Waiting for chat activity", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Create a new agent chat to visualize", { exact: true })).toHaveCount(
    0,
  );
});

async function expectCenteredControls(toolbar: Locator) {
  await expect(toolbar).toBeVisible();
  const controls = await toolbar.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const top = bounds.top + parseFloat(style.borderTopWidth);
    const bottom = bounds.bottom - parseFloat(style.borderBottomWidth);
    return Array.from(element.querySelectorAll('[role="button"]')).map((button) => {
      const rect = button.getBoundingClientRect();
      const icon = button.querySelector("svg")?.getBoundingClientRect();
      return {
        label: button.getAttribute("aria-label"),
        imbalance: rect.top - top - (bottom - rect.bottom),
        iconOffset: icon ? icon.top + icon.height / 2 - (rect.top + rect.height / 2) : 0,
      };
    });
  });
  expect(controls.length).toBeGreaterThanOrEqual(5);
  for (const control of controls) {
    expect(
      Math.abs(control.imbalance),
      `${control.label}: equal space above and below`,
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(control.iconOffset), `${control.label}: centered icon`).toBeLessThanOrEqual(
      0.5,
    );
  }
}

for (const compact of [false, true]) {
  test(`Visualizer toolbar centers controls (${compact ? "compact" : "wide"})`, async ({
    page,
  }, info) => {
    await page.setViewportSize(
      compact ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    );
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "visualizer-toolbar-",
      title: "Toolbar chat",
      initialPrompt: "Hello",
    });
    try {
      await openAgentRoute(page, agent);
      if (compact) {
        await page.getByTestId("workspace-header-menu-trigger").filter({ visible: true }).click();
        await page.getByRole("menuitem", { name: "Open Visualizer", exact: true }).click();
      } else {
        await page.getByTestId("workspace-visualizer-button").filter({ visible: true }).click();
      }
      const toolbar = page.getByTestId("visualizer-toolbar").filter({ visible: true });
      await expect(toolbar).toBeVisible({ timeout: 30_000 });
      await page.screenshot({ path: info.outputPath("visualizer-toolbar.png") });
      await expectCenteredControls(toolbar);
      await toolbar.getByRole("button", { name: "Visualizer chat", exact: false }).click();
      await page.getByText("All active chats", { exact: true }).filter({ visible: true }).click();
      await expectCenteredControls(toolbar);
      await toolbar.getByRole("button", { name: "Picture in picture", exact: true }).click();
      const pip = page.getByTestId("visualizer-window-pip");
      await expect(pip).toBeVisible();
      await expect(page.getByTestId("visualizer-tab")).toHaveCount(0);
      await expect(
        page.getByTestId(/^workspace-tab-plugin_workspace_15_otto-visualizer/),
      ).toHaveCount(0);
      await expect(
        page
          .getByRole("textbox", { name: "Message agent...", exact: true })
          .filter({ visible: true }),
      ).toBeVisible();
      await expect(
        page.getByRole("separator", { name: "Move Visualizer", exact: true }),
      ).toHaveCount(0);
      await dragVisualizerPip(page);
      await pip.hover();
      await expectCenteredControls(pip.getByTestId("visualizer-toolbar"));
      await page.screenshot({ path: info.outputPath("visualizer-pip-toolbar.png") });
      await pip.getByRole("button", { name: "Open Visualizer tab", exact: true }).click();
      await expect(pip).toHaveCount(0);
      await expect(page.getByTestId("visualizer-tab").filter({ visible: true })).toBeVisible();
      await page.getByRole("button", { name: "Visualizer options", exact: true }).click();
      await page.getByRole("menuitem", { name: "Chat background", exact: true }).click();
      await expect(page.getByTestId("visualizer-tab")).toHaveCount(0);
      await expect(
        page.getByTestId(/^workspace-tab-plugin_workspace_15_otto-visualizer/),
      ).toHaveCount(0);
      await expect(
        page.getByTestId("chat-visualizer-viewport").filter({ visible: true }),
      ).toBeVisible();
      await expect(
        page
          .getByRole("textbox", { name: "Message agent...", exact: true })
          .filter({ visible: true }),
      ).toBeVisible();
    } finally {
      await agent.client.archiveAgent(agent.agentId).catch(() => undefined);
      await agent.cleanup();
    }
  });
}

// OTTO(tab-drag): an interactive, cross-origin Visualizer frame cannot own the
// pointer during a workspace drag. Hit detection must still split the real pane.
test("workspace tab drop stays above the interactive Visualizer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "visualizer-tab-drag-",
    title: "Tab to split",
  });
  try {
    await openAgentRoute(page, agent);
    const tab = page.getByTestId(`workspace-tab-agent_${agent.agentId}`).filter({ visible: true });
    await expect(tab).toBeVisible();
    await page.getByTestId("workspace-visualizer-button").filter({ visible: true }).click();
    const frame = page.locator('iframe[title="Visualizer"]').filter({ visible: true });
    await expect(
      frame
        .contentFrame()
        .frameLocator('iframe[title="Visualizer content"]')
        .locator("canvas")
        .first(),
    ).toBeVisible({ timeout: 30_000 });
    const panes = page.getByTestId(/^workspace-pane-/).filter({ visible: true });
    const targetPane = panes.filter({ has: frame });
    await expect(panes).toHaveCount(1);
    await expect(targetPane.getByTestId("workspace-tabs-rail").filter({ has: tab })).toBeVisible();
    const source = await tab.boundingBox();
    const target = await frame.boundingBox();
    if (!source || !target) throw new Error("The tab and Visualizer must have visible bounds");
    const start = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
    const drop = { x: target.x + target.width - 24, y: target.y + target.height / 2 };
    expect(
      await frame.evaluate((node, { x, y }) => document.elementFromPoint(x, y) === node, drop),
    ).toBe(true);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 12, start.y, { steps: 3 });
    const shield = page.getByTestId("workspace-tab-drag-layer");
    await expect(shield).toBeVisible();
    await page.mouse.move(drop.x, drop.y, { steps: 10 });
    const preview = page.getByTestId("split-drop-preview");
    await expect(preview).toBeVisible();
    await expect(preview).toHaveCSS("pointer-events", "none");
    // The drag ghost sits over the shield. Its label and icon can be the hit,
    // particularly when dragging from the middle of a vertical tab.
    expect(
      await shield.evaluate((layer, { x, y }) => {
        const stack = document.elementsFromPoint(x, y);
        const ghost = layer.parentElement?.querySelector(
          '[data-testid="workspace-tab-drag-ghost"]',
        );
        return {
          shieldCoversDrop: stack.includes(layer),
          hitOnDragSurface: stack[0] === layer || ghost?.parentElement?.contains(stack[0]),
        };
      }, drop),
    ).toEqual({ shieldCoversDrop: true, hitOnDragSurface: true });
    await page.mouse.up();
    await expect(shield).toHaveCount(0);
    await expect(preview).toHaveCount(0);
    await expect(panes).toHaveCount(2);
    await expect(targetPane).toBeVisible();
    await expect(targetPane.getByTestId(`workspace-tab-agent_${agent.agentId}`)).toHaveCount(0);
    await expect(tab).toBeVisible();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    const agentPane = panes.filter({ has: tab });
    await expect
      .poll(async () => {
        const [left, right] = await Promise.all([
          targetPane.boundingBox(),
          agentPane.boundingBox(),
        ]);
        return left && right && right.x >= left.x + left.width;
      })
      .toBe(true);
  } finally {
    await page.close();
    await agent.cleanup();
  }
});
