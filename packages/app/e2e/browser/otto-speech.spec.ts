// OTTO(speech): activate the accessible disclosure button.
import { test, expect } from "../support/helpers/otto-provider-settings";
import { gotoAppShell, openSettings } from "../support/helpers/app";
import { getServerId } from "../support/helpers/server-id";
import {
  createSpeechHttpFixture,
  captureSpeechEvidence,
  preventSpeechCapture,
  speechDaemonOptions,
} from "../support/helpers/otto-speech";
import { connectDaemonClient } from "../support/helpers/daemon-client-loader";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { readSpeech, saveSpeech, type SpeechSnapshot } from "@getpaseo/plugin/otto/speech";
import { seedWorkspace } from "../support/helpers/seed-client";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import type { Locator, Page } from "@playwright/test";
const captureAttempts = new WeakMap<Page, { count: number }>();

async function expectPlaybackCorner(button: Locator) {
  const box = await button.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const bubble = el.closest('[data-testid="otto-assistant-bubble"]')!.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
      bottom: bubble.bottom - rect.bottom,
      right: bubble.right - rect.right,
    };
  });
  expect(box).toEqual({ width: 22, height: 22, bottom: 4, right: 4 });
}

test("header voice cues toggle mute without disabling the configured feature", async ({ page }) => {
  const client = await connectDaemonClient<
    Pick<DaemonClient, "connect" | "close" | "invokePluginRpc">
  >({ clientIdPrefix: "header-speech" });
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "cues-header-",
    title: "Voice cue controls",
  });
  try {
    const hostId = getServerId();
    const current = readSpeech.output.parse(
      await client.invokePluginRpc("otto-speech", readSpeech.name, { hostId }),
    );
    const settings = structuredClone(current.settings);
    settings.voice.enabled = true;
    await client.invokePluginRpc("otto-speech", saveSpeech.name, {
      hostId,
      expectedRevision: current.revision,
      settings,
      credentials: { stt: { kind: "keep" }, tts: { kind: "keep" } },
    });
    await openAgentRoute(page, agent);
    const button = page.getByTestId("workspace-voice-cues-button");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await page.evaluate(() => {
      const write = Storage.prototype.setItem;
      let reject = true;
      Storage.prototype.setItem = function (key, value) {
        if (key === "@otto:app-settings" && reject) {
          reject = false;
          throw new Error("Isolated settings write failure");
        }
        return write.call(this, key, value);
      };
    });
    await button.click();
    await expect(
      page.getByText("Voice cues could not be changed. Try again.", { exact: true }),
    ).toBeVisible();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(button.locator("svg")).toHaveCount(2);
    await page.reload();
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    expect(
      await page.evaluate(() => {
        const preferences = JSON.parse(localStorage.getItem("@otto:app-settings")!);
        return { enabled: preferences.agentVoiceCues, muted: preferences.agentVoiceCuesMuted };
      }),
    ).toEqual({ enabled: true, muted: false });
    expect(captureAttempts.get(page)?.count).toBe(0);
  } finally {
    await client.close();
    await agent.cleanup();
  }
});

test.use(speechDaemonOptions);
test.beforeEach(async ({ page }) => {
  page.setDefaultTimeout(30000);
  captureAttempts.set(page, await preventSpeechCapture(page));
});
for (const compact of [false, true]) {
  test(`Speech host settings, real playback, failure and stale-save recovery (${compact ? "compact" : "wide"})`, async ({
    page,
    e2eWorker,
  }, testInfo) => {
    void e2eWorker;
    test.setTimeout(120000);
    if (compact) await page.setViewportSize({ width: 390, height: 844 });
    const fixture = await createSpeechHttpFixture();
    const client = await connectDaemonClient<
      Pick<DaemonClient, "connect" | "close" | "invokePluginRpc">
    >({ clientIdPrefix: "otto-speech-ui" });
    const hostId = getServerId();
    const read = async () =>
      readSpeech.output.parse(
        await client.invokePluginRpc("otto-speech", readSpeech.name, { hostId }),
      );
    const write = async (current: SpeechSnapshot, settings: SpeechSnapshot["settings"]) =>
      saveSpeech.output.parse(
        await client.invokePluginRpc("otto-speech", saveSpeech.name, {
          hostId,
          expectedRevision: current.revision,
          settings,
          credentials: { stt: { kind: "keep" }, tts: { kind: "keep" } },
        }),
      );
    try {
      const initial = await read();
      const settings = structuredClone(initial.settings);
      settings.dictation.enabled = false;
      settings.voice = {
        enabled: true,
        turnDetection: "openai",
        stt: { provider: "openai", model: "whisper-1", language: "en" },
        tts: { provider: "openai", model: "FixtureModel", voice: "FixtureVoice", speed: 1 },
      };
      settings.openai = { sttBaseUrl: fixture.url, ttsBaseUrl: fixture.url };
      await client.invokePluginRpc("otto-speech", saveSpeech.name, {
        hostId,
        expectedRevision: initial.revision,
        settings,
        credentials: {
          stt: { kind: "replace", value: "isolated-stt-fixture-key" },
          tts: { kind: "replace", value: "isolated-tts-fixture-key" },
        },
      });
      await expect.poll(async () => (await read()).readiness.tts.available).toBe(true);
      expect((await read()).settings.voice.tts).toEqual(settings.voice.tts);
      await gotoAppShell(page);
      if (compact) {
        await page.getByRole("button", { name: "Open menu", exact: true }).first().click();
        await page.locator('[data-testid="sidebar-settings"]:visible').first().click();
      } else await openSettings(page);
      await page.getByTestId("settings-host-section-agents").click();
      // OTTO(speech): Agents owns these controls on both wide and compact layouts.
      await expect(page.getByTestId("settings-feature-speech")).toHaveCount(0);
      await expect(
        page.getByRole("switch", { name: "Enable Hey Otto", exact: true }),
      ).toBeDisabled();
      await expect(page.getByText("Text to speech", { exact: true })).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Speech model", exact: true })).toHaveValue(
        "FixtureModel",
      );
      const speed = page.getByRole("textbox", { name: "Speaking speed", exact: true });
      await speed.fill("0.75");
      await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "Voice: FixtureVoice", exact: true }).click();
      await page.getByText("alloy", { exact: true }).last().click();
      await expect(page.getByRole("textbox", { name: "Custom voice ID", exact: true })).toHaveValue(
        "alloy",
      );
      await expect(page.getByRole("textbox", { name: "Speech model", exact: true })).toHaveValue(
        "FixtureModel",
      );

      await expect
        .poll(async () => (await read()).settings.voice.tts)
        .toEqual({ provider: "openai", model: "FixtureModel", voice: "alloy", speed: 0.75 });
      await page.getByRole("button", { name: "Preview voice", exact: true }).click();
      await expect.poll(() => fixture.requests.length).toBe(1);
      expect(fixture.requests[0]).toMatchObject({
        model: "FixtureModel",
        voice: "alloy",
        speed: 0.75,
      });
      await expect(page.getByText("Playing preview…", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Stop preview", exact: true }).click();
      await expect(page.getByRole("button", { name: "Preview voice", exact: true })).toBeVisible();
      fixture.failNext();
      await page.getByRole("button", { name: "Preview voice", exact: true }).click();
      await expect(
        page.getByText(/Speech playback failed\. Check the host speech settings/),
      ).toBeVisible();
      await page.getByRole("button", { name: "Preview voice", exact: true }).click();
      await expect.poll(() => fixture.requests.length).toBe(3);
      await expect(
        page.getByText(/Speech playback failed\. Check the host speech settings/),
      ).toHaveCount(0);
      await page.getByRole("button", { name: "Stop preview", exact: true }).click();
      const peer = await read();
      const changed = structuredClone(peer.settings);
      changed.voice.tts.speed = 1.2;
      await write(peer, changed);
      await speed.fill("0.8");
      await expect(page.getByText(/Your edits are retained[.;] reload/i)).toBeVisible();
      await expect(speed).toHaveValue("0.8");
      expect((await read()).settings.voice.tts.speed).toBe(1.2);
      page.once("dialog", (dialog) => void dialog.dismiss());
      await page.getByRole("button", { name: "Reload saved", exact: true }).click();
      await expect(speed).toHaveValue("0.8");
      page.once("dialog", (dialog) => void dialog.accept());
      await page.getByRole("button", { name: "Reload saved", exact: true }).click();
      await expect(speed).toHaveValue("1.2");
      await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
      expect(await page.locator("body").innerText()).not.toContain("isolated-tts-fixture-key");
      expect(captureAttempts.get(page)?.count).toBe(0);
      const screenshot = testInfo.outputPath(`speech-${compact ? "compact" : "wide"}.png`);
      await page.screenshot({ path: screenshot, fullPage: true });
      await testInfo.attach(`Speech ${compact ? "compact" : "wide"}`, {
        path: screenshot,
        contentType: "image/png",
      });
    } catch (error) {
      await captureSpeechEvidence(page, testInfo, read);
      throw error;
    } finally {
      try {
        await client.close();
      } finally {
        await fixture.close();
      }
    }
  });
}

for (const compact of [false, true]) {
  test(`Speech reads a settled reply and new chat replies without replaying history (${compact ? "compact" : "wide"})`, async ({
    page,
    ottoProvider,
  }, testInfo) => {
    test.setTimeout(120000);
    if (compact) await page.setViewportSize({ width: 390, height: 844 });
    const fixture = await createSpeechHttpFixture();
    const client = await connectDaemonClient<
      Pick<DaemonClient, "connect" | "close" | "invokePluginRpc">
    >({ clientIdPrefix: "otto-speech-chat" });
    const workspace = await seedWorkspace({
      repoPrefix: "otto-speech-",
      title: "Speech",
      git: false,
    });
    try {
      const hostId = getServerId();
      const initial = readSpeech.output.parse(
        await client.invokePluginRpc("otto-speech", readSpeech.name, { hostId }),
      );
      const settings = structuredClone(initial.settings);
      settings.dictation.enabled = false;
      settings.voice = {
        enabled: true,
        turnDetection: "openai",
        stt: { provider: "openai", model: "whisper-1", language: "en" },
        tts: { provider: "openai", model: "FixtureModel", voice: "FixtureVoice", speed: 1 },
      };
      settings.openai = { sttBaseUrl: fixture.url, ttsBaseUrl: fixture.url };
      await client.invokePluginRpc("otto-speech", saveSpeech.name, {
        hostId,
        expectedRevision: initial.revision,
        settings,
        credentials: {
          stt: { kind: "replace", value: "isolated-fixture" },
          tts: { kind: "replace", value: "isolated-fixture" },
        },
      });
      await expect
        .poll(
          async () =>
            readSpeech.output.parse(
              await client.invokePluginRpc("otto-speech", readSpeech.name, { hostId }),
            ).readiness.tts.available,
        )
        .toBe(true);
      await gotoAppShell(page);
      if (compact) {
        await page.getByRole("button", { name: "Open menu", exact: true }).first().click();
        await page.locator('[data-testid="sidebar-settings"]:visible').first().click();
      } else await openSettings(page);
      await page.getByTestId("settings-host-section-agents").click();
      await page.getByRole("button", { name: "Agent voice cues", exact: true }).click();
      await page.getByRole("switch", { name: "Spoken activity cues", exact: true }).click();
      await expect(
        page.getByRole("switch", { name: "Spoken activity cues", exact: true }),
      ).not.toBeChecked();
      ottoProvider.replyWith(() => "The first reply is ready to read.");
      await ottoProvider.refreshCatalog();
      const agent = await workspace.client.createAgent({
        provider: "openai-compatible",
        model: "fixture",
        cwd: workspace.repoPath,
        workspaceId: workspace.workspaceId,
        initialPrompt: "Say the first reply.",
        title: "Speech acceptance chat",
      });
      await workspace.client.waitForFinish(agent.id, 20000);
      await openAgentRoute(page, { workspaceId: workspace.workspaceId, agentId: agent.id });
      await expect(
        page
          .getByRole("textbox", { name: "Message agent...", exact: true })
          .filter({ visible: true }),
      ).toBeEditable();
      const read = page
        .getByRole("button", { name: "Read aloud", exact: true })
        .filter({ visible: true });
      await expect(read).toHaveCount(1);
      const bubble = page.getByTestId("otto-assistant-bubble").filter({ visible: true }).first();
      const slot = bubble.getByTestId("otto-assistant-playback");
      await expect(bubble.getByRole("button", { name: "Read aloud", exact: true })).toHaveCount(1);
      await expect(slot).toHaveCSS("position", "absolute");
      await expectPlaybackCorner(read);
      const beforeHover = await bubble.boundingBox();
      expect(beforeHover).not.toBeNull();
      await bubble.hover();
      await expect(slot).toHaveCSS("opacity", "1");
      expect(await bubble.boundingBox()).toEqual(beforeHover);
      await expectPlaybackCorner(read);
      await bubble.screenshot({ path: testInfo.outputPath("short-reply.png") });
      const textBounds = await bubble
        .getByText("The first reply is ready to read.", { exact: true })
        .boundingBox();
      const playbackBounds = await slot.boundingBox();
      expect(textBounds).not.toBeNull();
      expect(playbackBounds).not.toBeNull();
      expect(textBounds!.x + textBounds!.width).toBeLessThanOrEqual(playbackBounds!.x);
      expect(
        await slot.evaluate((element) => {
          const outer = element.parentElement!.getBoundingClientRect();
          const inner = element.getBoundingClientRect();
          const style = getComputedStyle(element.parentElement!);
          return {
            inside:
              inner.left >= outer.left &&
              inner.right <= outer.right &&
              inner.top >= outer.top &&
              inner.bottom <= outer.bottom,
            leftCorner:
              parseFloat(style.borderTopLeftRadius) < parseFloat(style.borderTopRightRadius),
            roundedBottom:
              style.borderBottomLeftRadius === style.borderTopRightRadius &&
              style.borderBottomRightRadius === style.borderTopRightRadius,
            hugsShortReply:
              outer.width < element.parentElement!.parentElement!.getBoundingClientRect().width,
            filled: style.backgroundColor !== "rgba(0, 0, 0, 0)",
          };
        }),
      ).toEqual({
        inside: true,
        leftCorner: true,
        roundedBottom: true,
        hugsShortReply: true,
        filled: true,
      });
      expect(fixture.requests).toHaveLength(0);
      await read.click();
      await expect.poll(() => fixture.requests.length).toBe(1);
      expect(fixture.requests[0]).toMatchObject({ input: "The first reply is ready to read." });
      await expect(page.getByRole("button", { name: "Stop reading", exact: true })).toBeVisible();
      await expectPlaybackCorner(page.getByRole("button", { name: "Stop reading", exact: true }));
      await page.getByRole("button", { name: "Stop reading", exact: true }).click();
      const autoRead = page.getByRole("button", {
        name: "Read new replies in this chat",
        exact: true,
      });
      const previousTool = autoRead.locator(
        'xpath=preceding::*[@tabindex="0"][@role="button" or self::button][1]',
      );
      await previousTool.focus();
      await page.keyboard.press("Tab");
      await expect(autoRead).toBeFocused();
      await expect(autoRead).toHaveCSS("outline-style", "solid");
      await expect(autoRead).toHaveCSS("outline-width", "2px");
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("button", { name: "Stop automatic reading in this chat", exact: true }),
      ).toBeVisible();
      const longReply =
        "This longer reply is read automatically and wraps across multiple lines so the speaker must stay in the bottom right corner as the message grows.";
      ottoProvider.replyWith(() => longReply);
      const composer = page
        .getByRole("textbox", { name: "Message agent...", exact: true })
        .filter({ visible: true });
      await composer.fill("Say the next reply.");
      await page.getByRole("button", { name: "Send message", exact: true }).click();
      await expect
        .poll(() => fixture.requests.some((request) => request.input === longReply), {
          timeout: 20000,
        })
        .toBe(true);
      await expect(page.getByRole("button", { name: "Stop reading", exact: true })).toBeVisible();
      await expectPlaybackCorner(page.getByRole("button", { name: "Stop reading", exact: true }));
      await page.getByRole("button", { name: "Stop reading", exact: true }).click();
      const count = fixture.requests.length;
      await page.reload();
      await expect(read).toHaveCount(2);
      const longBubble = page.getByTestId("otto-assistant-bubble").filter({ hasText: longReply });
      await longBubble.hover();
      await expectPlaybackCorner(
        longBubble.getByRole("button", { name: "Read aloud", exact: true }),
      );
      expect((await longBubble.boundingBox())!.height).toBeGreaterThan(beforeHover!.height);
      await longBubble.screenshot({ path: testInfo.outputPath("long-reply.png") });
      await expect(
        page.getByRole("button", { name: "Stop automatic reading in this chat", exact: true }),
      ).toBeVisible();
      expect(fixture.requests).toHaveLength(count);
      expect(captureAttempts.get(page)?.count).toBe(0);
      const screenshot = testInfo.outputPath(`speech-chat-${compact ? "compact" : "wide"}.png`);
      await page.screenshot({ path: screenshot, fullPage: true });
      await testInfo.attach(`Speech chat ${compact ? "compact" : "wide"}`, {
        path: screenshot,
        contentType: "image/png",
      });
    } catch (error) {
      await captureSpeechEvidence(page, testInfo, async () => ({
        speech: readSpeech.output.parse(
          await client.invokePluginRpc("otto-speech", readSpeech.name, { hostId: getServerId() }),
        ),
        requests: fixture.requests,
      }));
      throw error;
    } finally {
      await workspace.cleanup();
      await client.close();
      await fixture.close();
    }
  });
}
