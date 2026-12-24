import { test, expect } from "../support/fixtures";
import { getServerId } from "../support/helpers/server-id";
import { buildSettingsHostSectionRoute } from "@/utils/host-routes";
import { connectDaemonClient } from "../support/helpers/daemon-client-loader";
import {
  agentProfileRow,
  openAgentProfileSettings,
  openCompactAgentProfileSettings,
  openAgentProfileEditor,
  openModelPicker,
  openProfilePicker,
  applyProfileFromPicker,
  profilePickerRow,
  closeModelPicker,
} from "../support/helpers/agent-profiles";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { expectComposerVisible } from "../support/helpers/composer";
import { openMobileAgentSidebar, closeMobileAgentSidebar } from "../support/helpers/sidebar";
import type { MutableDaemonConfig, MutableDaemonConfigPatch } from "@getpaseo/protocol/messages";

import type { Locator, Page } from "@playwright/test";
async function expectSidebarTeamInsets(picker: Locator) {
  // OTTO(agent-teams): measure the full-width sidebar field. Its adjacent shortcuts differ by platform.
  await expect
    .poll(() =>
      picker.evaluate((node) => {
        const field = node.parentElement!.getBoundingClientRect();
        const trigger = node.getBoundingClientRect();
        const left = trigger.left - field.left;
        const right = field.right - trigger.right;
        return left > 0 && right > 0 && Math.abs(left - right) < 1;
      }),
    )
    .toBe(true);
}

async function expectTeamPopupToMatchTrigger(page: Page, picker: Locator) {
  const popup = page.getByTestId("combobox-desktop-container").filter({ visible: true });
  await expect(popup).toBeVisible();
  await expect
    .poll(async () => {
      const [trigger, menu] = await Promise.all([picker.boundingBox(), popup.boundingBox()]);
      if (!trigger || !menu) return null;
      return Math.abs(trigger.x - menu.x) < 1 && Math.abs(trigger.width - menu.width) < 1;
    })
    .toBe(true);
}

interface RosterClient {
  fetchAgent(input: { agentId: string }): Promise<{
    agent: { labels: Record<string, string>; model: string | null; provider: string };
  } | null>;
  connect(): Promise<void>;
  getDaemonConfig(): Promise<{ config: MutableDaemonConfig }>;
  patchDaemonConfig(p: MutableDaemonConfigPatch): Promise<unknown>;
  close(): Promise<void>;
}
test("Team settings preserve ordered members across wide and compact edits", async ({ page }) => {
  const client = await connectDaemonClient<RosterClient>({ clientIdPrefix: "otto-team-editor" });
  const { config } = await client.getDaemonConfig();
  const original = config.agentTeams?.teams ?? [];
  const profileId = (name: string) => config.agentProfiles?.find((item) => item.name === name)?.id;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  try {
    await page.setViewportSize({ width: 1550, height: 930 });
    await page.goto(buildSettingsHostSectionRoute(getServerId(), "teams"));
    await button("New team").click();
    const editor = page.getByTestId("team-editor");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByTestId("team-search")).toBeInViewport();
    await editor.getByTestId("team-name").fill("Review crew");
    const filter = editor.getByTestId("team-member-search");
    await filter.fill("advisor");
    await expect(editor.getByRole("switch", { name: "Atlas" })).toHaveCount(0);
    await expect(editor.getByRole("switch", { name: "Sage" })).toBeVisible();
    await filter.fill("");
    for (const name of ["Atlas", "Sage"])
      await editor.getByRole("switch", { name, exact: true }).click();
    await button("Move Sage up").click();
    await expect(button("Create team")).toBeInViewport();
    await button("Create team").click();
    await button("Review crew, 2").click();
    await expect(editor.getByRole("switch").first()).toHaveAttribute("aria-label", "Sage");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(button("Save changes")).toBeInViewport();
    await expect(page.getByTestId("teams-sidebar")).toBeHidden();
    await expect(page.getByTestId("team-search")).toBeHidden();
    await editor.getByTestId("team-name").fill("Revised crew");
    await button("Save changes").click();
    await expect(button("Revised crew, 2")).toBeVisible();
    await expect
      .poll(
        async () =>
          (await client.getDaemonConfig()).config.agentTeams?.teams?.find(
            (team) => team.name === "Revised crew",
          )?.memberIds,
      )
      .toEqual([profileId("Sage"), profileId("Atlas")]);
    await button("Revised crew, 2").click();
    await editor.getByTestId("team-name").fill("Discard this");
    const dialog = page.waitForEvent("dialog").then(async (prompt) => {
      await prompt.accept();
      return prompt.message();
    });
    await button("Cancel").click();
    expect(await dialog).toContain("Discard team changes?");
    await expect(button("Revised crew, 2")).toBeVisible();
  } finally {
    await client.patchDaemonConfig({ agentTeams: { teams: original } });
    await client.close();
  }
});

for (const width of [1280, 390]) {
  test(`Team switch scopes the picker and keeps the current chat at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width, height: 844 });
    const client = await connectDaemonClient<RosterClient>({ clientIdPrefix: "otto-team-browser" });
    const { config } = await client.getDaemonConfig();
    const workspace = await seedMockAgentWorkspace({
      repoPrefix: "otto-team-ui-",
      title: "Team selection",
      model: "one-minute-stream",
      modeId: "load-test",
    });
    const profile = {
      id: "chatter-a",
      name: "Aster",
      provider: "mock",
      model: "one-minute-stream",
      roles: ["chatter"],
    };
    const second = { ...profile, id: "chatter-b", name: "Birch" };
    const writer = { ...profile, id: "writer", name: "Writer only", roles: ["writer"] };
    const secondTeamName = "Team B with a longer name for the sidebar dropdown";
    try {
      await client.patchDaemonConfig({
        agentProfiles: [profile, second, writer],
        agentTeams: {
          activeTeamId: "a",
          teams: [
            { id: "a", name: "Team A", memberIds: [profile.id, writer.id] },
            { id: "b", name: secondTeamName, memberIds: [second.id] },
          ],
        },
      });
      await openAgentRoute(page, workspace);
      await expectComposerVisible(page);
      await openProfilePicker(page, width < 720);
      const currentProfile = page.getByTestId("current-chat-profile");
      await expect(currentProfile).toHaveCount(0);
      await expect(profilePickerRow(page, profile.name)).toBeVisible();
      await expect(profilePickerRow(page, writer.name)).toHaveCount(0);
      await applyProfileFromPicker(page, profile.name);
      await expect
        .poll(
          async () => {
            const snapshot = await client.fetchAgent({ agentId: workspace.agentId });
            return (
              snapshot?.agent.labels?.["otto.profile"] ||
              (
                await page
                  .getByText(/unavailable|failed|disconnected|Update the host/i)
                  .allTextContents()
              ).join(" ")
            );
          },
          { message: "Owning daemon acknowledges the chosen Profile before switching Teams" },
        )
        .toContain(profile.name);
      if (width < 720) await openMobileAgentSidebar(page);
      const teamPicker = page.getByTestId("active-team-switcher").filter({ visible: true }).first();
      await expectSidebarTeamInsets(teamPicker);
      await teamPicker.click();
      if (width >= 720) await expectTeamPopupToMatchTrigger(page, teamPicker);
      await page
        .getByText(secondTeamName, { exact: true })
        .filter({ visible: true })
        .last()
        .click();
      await expect
        .poll(async () => (await client.getDaemonConfig()).config.agentTeams?.activeTeamId)
        .toBe("b");
      if (width < 720) await closeMobileAgentSidebar(page);
      await openProfilePicker(page, width < 720);
      await expect(profilePickerRow(page, second.name)).toBeVisible();
      await expect(profilePickerRow(page, profile.name)).toHaveCount(0);
      await expect(currentProfile).toBeInViewport();
      await expect(currentProfile).toHaveText(`Current profile · ${profile.name}`);
      const retained = (await client.fetchAgent({ agentId: workspace.agentId }))?.agent;
      expect(retained).toMatchObject({ provider: profile.provider, model: profile.model });
      expect(JSON.parse(retained?.labels["otto.profile"] ?? "null")).toMatchObject({
        id: profile.id,
        name: profile.name,
      });
      if (width >= 720) await closeModelPicker(page);
      else {
        // Same provider/model, but an explicit bare-model pick releases the existing Profile.
        await page.getByTestId("agent-controls-model").click();
        await page
          .getByTestId("mobile-model-page")
          .getByTestId("model-row-mock-one-minute-stream")
          .click();
        await expect
          .poll(
            async () =>
              (await client.fetchAgent({ agentId: workspace.agentId }))?.agent.labels?.[
                "otto.profile"
              ] ?? null,
          )
          .toBeNull();
        await expect(currentProfile).toHaveCount(0);
      }
    } finally {
      await workspace.client.archiveAgent(workspace.agentId).catch(() => undefined);
      await workspace.cleanup();
      await client.patchDaemonConfig({
        agentProfiles: config.agentProfiles ?? [],
        agentTeams: {
          teams: config.agentTeams?.teams ?? [],
          activeTeamId: config.agentTeams?.activeTeamId ?? null,
        },
      });
      await client.close();
    }
  });
}

test("Host settings restore a missing Crew member and persist four editable voice cues", async ({
  page,
}) => {
  const client = await connectDaemonClient<RosterClient>({
    clientIdPrefix: "otto-profile-authoring",
  });
  const { config } = await client.getDaemonConfig();
  const original = config.agentProfiles ?? [];
  const p = { id: "voice-author", name: "Authoring fixture", provider: "mock", roles: ["writer"] };
  try {
    expect(config.agentTeams?.teams?.some((t) => t.name === "The Otto Crew")).toBe(true);
    expect(original.some((item) => item.name === "Vera")).toBe(true);
    await client.patchDaemonConfig({
      agentProfiles: [...original.filter((item) => item.name !== "Vera"), p],
    });
    await openAgentProfileSettings(page);
    await page.getByTestId("settings-host-section-teams").click();
    await page.getByRole("button", { name: "Restore missing", exact: true }).click();
    await expect(page.getByRole("button", { name: "Restore missing", exact: true })).toHaveCount(0);
    await page.getByTestId("settings-host-section-agent-profiles").click();
    await expect(agentProfileRow(page, "Vera")).toBeVisible();
    await agentProfileRow(page, p.name).hover();
    await page.getByTestId("agent-profile-menu-" + p.id).click();
    await page.getByTestId("agent-profile-edit-" + p.id).click();
    const editor = page
      .getByTestId("agent-profile-drawer")
      .or(page.getByTestId("agent-profile-edit-modal"));
    await expect(
      editor.getByRole("button", { name: "Generate prompt", exact: true }),
    ).toBeVisible();
    const voice = editor.getByRole("button", { name: "Voice cues", exact: true });
    await expect(voice).toBeInViewport({ ratio: 1 });
    await voice.click();
    await expect(
      editor.getByRole("button", { name: "Generate voice lines", exact: true }),
    ).toBeVisible();
    const cues = {
      join: ["Hello."],
      thinking: ["Working."],
      waiting: ["Waiting."],
      done: ["Finished."],
    };
    for (const [moment, lines] of Object.entries(cues))
      await editor.getByTestId(`profile-cue-${moment}`).fill(lines[0]);
    await editor.getByTestId("agent-profile-save-button").click();
    await expect
      .poll(
        async () =>
          (await client.getDaemonConfig()).config.agentProfiles?.find((item) => item.id === p.id)
            ?.voiceCues,
      )
      .toEqual(cues);
  } finally {
    await client.patchDaemonConfig({ agentProfiles: original });
    await client.close();
  }
});

test("Phone profile editor shows all four saved voice cues and keeps multi-line edits", async ({
  page,
}, testInfo) => {
  const client = await connectDaemonClient<RosterClient>({ clientIdPrefix: "otto-phone-cues" });
  const original = (await client.getDaemonConfig()).config.agentProfiles ?? [];
  const voiceCues = {
    join: ["On it.", "Here we go."],
    thinking: ["Working."],
    waiting: ["Waiting for the team."],
    done: ["Finished."],
  };
  const profile = { id: "phone-voice", name: "Voice fixture", provider: "mock", voiceCues };
  try {
    await client.patchDaemonConfig({ agentProfiles: [...original, profile] });
    await page.setViewportSize({ width: 390, height: 844 });
    await openCompactAgentProfileSettings(page);
    await openAgentProfileEditor(page, profile.name);
    const voice = page.getByRole("button", { name: "Voice cues", exact: true });
    await expect(voice).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("agent-profile-save-button")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("phone-profile.png") });
    await voice.click();
    for (const [moment, lines] of Object.entries(voiceCues)) {
      await expect(page.getByTestId("profile-cue-" + moment)).toHaveValue(lines.join("\n"));
    }
    for (const label of ["Starting", "Thinking", "Waiting", "Completed"]) {
      await expect(page.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(page.getByTestId("profile-cue-join")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("phone-voice-cues.png") });
    const done = page.getByTestId("profile-cue-done");
    await done.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("phone-cue-lines.png") });
    await done.fill("Finished.\nAll set.");
    await page.getByRole("button", { name: "Profile", exact: true }).click();
    await voice.click();
    await expect(done).toHaveValue("Finished.\nAll set.");
    await page.getByTestId("agent-profile-save-button").click();
    await expect
      .poll(
        async () =>
          (await client.getDaemonConfig()).config.agentProfiles?.find(
            (item) => item.id === profile.id,
          )?.voiceCues,
      )
      .toEqual({ ...voiceCues, done: ["Finished.", "All set."] });
  } finally {
    await client.patchDaemonConfig({ agentProfiles: original });
    await client.close();
  }
});

test("Changing models in an existing chat preserves the conversation and new-chat defaults", async ({
  page,
}) => {
  const client = await connectDaemonClient<RosterClient>({ clientIdPrefix: "otto-live-model" });
  const { config } = await client.getDaemonConfig();
  const original = config.agentProfiles ?? [];
  const prompt = "Keep this message when changing models.";
  const chat = await seedMockAgentWorkspace({
    repoPrefix: "otto-live-model-",
    title: "Model switch",
    initialPrompt: prompt,
    model: "ten-second-stream",
    modeId: "load-test",
  });
  const first = {
    id: "model-switcher",
    name: "Model Switcher",
    provider: "mock",
    model: "one-minute-stream",
    roles: ["chatter"],
  };
  try {
    await client.patchDaemonConfig({
      agentProfiles: [...original, first],
      agentTeams: { activeTeamId: null },
    });
    await openAgentRoute(page, chat);
    await expectComposerVisible(page);
    await expect(page.getByText(prompt, { exact: true }).first()).toBeVisible();
    await chat.client.waitForAgentUpsert(chat.agentId, (agent) => agent.status === "idle", 30000);
    const prefs = () => page.evaluate(() => localStorage.getItem("@otto:create-agent-preferences"));
    const baseline = await prefs();
    await openModelPicker(page);
    await applyProfileFromPicker(page, first.name);
    await expect
      .poll(async () => {
        const a = (await client.fetchAgent({ agentId: chat.agentId }))?.agent;
        return [a?.model, a?.provider, !!a?.labels?.["otto.profile"]];
      })
      .toEqual([first.model, "mock", true]);
    await openModelPicker(page);
    await page
      .getByTestId("model-row-mock-ten-second-stream")
      .filter({ visible: true })
      .first()
      .click();
    await expect
      .poll(async () => {
        const a = (await client.fetchAgent({ agentId: chat.agentId }))?.agent;
        return [a?.model, !!a?.labels?.["otto.profile"]];
      })
      .toEqual(["ten-second-stream", false]);
    await expect(page.getByText(prompt, { exact: true }).first()).toBeVisible();
    expect(await prefs()).toBe(baseline);
  } finally {
    await chat.client.archiveAgent(chat.agentId).catch(() => undefined);
    await chat.cleanup();
    await client.patchDaemonConfig({
      agentProfiles: original,
      agentTeams: { activeTeamId: config.agentTeams?.activeTeamId ?? null },
    });
    await client.close();
  }
});
