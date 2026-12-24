import { test, expect } from "../../app/e2e/support/fixtures";
import { openSettings } from "../../app/e2e/support/helpers/app";
import { openAgentRoute, seedMockAgentWorkspace } from "../../app/e2e/support/helpers/mock-agent";
import {
  preventSpeechCapture,
  speechDaemonOptions,
} from "../../app/e2e/support/helpers/otto-speech";

test.use(speechDaemonOptions);

test("header transcription keeps its opt-in when paused and recovers from a native error", async ({
  page,
}, info) => {
  const attempts = await preventSpeechCapture(page);
  // The IPC adapter never captures audio or downloads a model. All renderer UI and storage are real.
  await page.addInitScript(() => {
    const listeners = new Map<string, Set<(payload: unknown) => void>>();
    let enabled = sessionStorage.getItem("recorder-runtime") === "on";
    const status = () => ({
      available: true,
      enabled,
      modelReady: true,
      modelBytes: 1,
      state: "ready" as const,
      detail: "Ready",
    });
    const set = async (value: boolean) => {
      if (Reflect.get(window, "rejectRecorderAction")) {
        Reflect.set(window, "rejectRecorderAction", false);
        throw new Error("Isolated recorder action failure");
      }
      enabled = value;
      sessionStorage.setItem("recorder-runtime", value ? "on" : "off");
      for (const listener of listeners.get("zoom-recorder-status") ?? []) listener(status());
      return status();
    };
    window.paseoDesktop = {
      platform: "darwin",
      events: {
        on: async (event, handler) => {
          const group = listeners.get(event) ?? new Set();
          group.add(handler);
          listeners.set(event, group);
          return () => {
            group.delete(handler);
          };
        },
      },
      zoomRecorder: {
        status: async () => status(),
        enable: () => set(true),
        disable: () => set(false),
        deleteModel: () => set(false),
        listTranscripts: async () => [],
        updateTranscript: async () => null,
        deleteTranscript: async () => true,
      },
    };
  });
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "transcription-header-",
    title: "Transcription controls",
  });
  try {
    await openAgentRoute(page, agent);
    const icon = page.getByTestId("workspace-transcription-button");
    await expect(icon).toHaveCount(0);
    await openSettings(page);
    const recorder = page.getByRole("switch", { name: "Record Zoom meetings", exact: true });
    await expect(page.getByTestId("settings-section-integrations")).toBeVisible();
    await expect(recorder).toHaveCount(0);
    await page.getByTestId("settings-section-integrations").click();
    await expect(recorder).toHaveCount(1);
    await page.getByTestId("settings-section-general").click();
    await expect(recorder).toHaveCount(0);
    await page.getByTestId("settings-search-input").fill("Zoom meetings");
    await page.getByTestId("settings-search-result-desktop-zoom-recorder").click();
    await expect(page).toHaveURL(/\/settings\/integrations\?setting=desktop-zoom-recorder$/);
    await expect(recorder).not.toBeChecked();
    await recorder.click();
    await openAgentRoute(page, agent);
    await expect(icon).toHaveAttribute("aria-pressed", "true");
    await icon.click();
    await page.getByRole("button", { name: "Pause transcription", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Resume transcription", exact: true }),
    ).toBeEnabled();
    await page.reload();
    await expect(icon).toHaveAttribute("aria-pressed", "false");
    await expect(icon.locator("svg")).toHaveCount(2);
    await icon.click();
    await page.evaluate(() => Reflect.set(window, "rejectRecorderAction", true));
    await page.getByRole("button", { name: "Resume transcription", exact: true }).click();
    await expect(
      page.getByText("Could not change transcription. Try again.", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Resume transcription", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Pause transcription", exact: true }),
    ).toBeEnabled();
    await expect(
      page.getByText("Could not change transcription. Try again.", { exact: true }),
    ).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("transcription-header.png") });
    expect(attempts.count).toBe(0);
  } finally {
    await agent.cleanup();
  }
});
