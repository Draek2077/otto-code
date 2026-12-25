import { expectAppRoute } from "../support/helpers/route-assertions";
import { buildHostWorkspaceRoute, buildSessionsRoute } from "../../src/utils/host-routes";
import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { createMockIdleAgent } from "../support/helpers/archive-tab";
import { openCommandCenter } from "../support/helpers/command-center";
import { addConnectedHostAndReload } from "../support/helpers/hosts";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { chooseFromPhoneMore } from "../support/helpers/phone-sidebar";
import { getServerId } from "../support/helpers/server-id";
import { startIsolatedHostDaemon } from "../support/helpers/isolated-host-daemon";
import { seedWorkspace } from "../support/helpers/seed-client";

function nonce() {
  return randomUUID().replaceAll("-", "").slice(0, 12);
}

async function confirmArchive(page: Page, action: "dismiss" | "accept") {
  const shown = page.waitForEvent("dialog");
  const click = page.getByTestId("sessions-clear-archived").click();
  const dialog = await shown;
  const message = dialog.message();
  await dialog[action]();
  await click;
  return message;
}

test.describe("Otto History restoration", () => {
  test.describe.configure({ timeout: 180_000 });

  test("History keeps the docked sidebar usable for returning to a workspace", async ({ page }) => {
    const workspace = await seedMockAgentWorkspace({
      repoPrefix: "otto-history-navigation-",
      title: "History navigation",
    });
    try {
      await openAgentRoute(page, workspace);
      const serverId = getServerId();
      const row = page.getByTestId(`sidebar-workspace-row-${serverId}:${workspace.workspaceId}`);
      await expect(row).toBeInViewport();
      await openSessions(page);
      await expect(row).toBeInViewport();
      await page.getByTestId("sessions-archive-archived").click();
      const toggle = page.getByTestId("menu-button").filter({ visible: true });
      await toggle.click();
      await expect(row).not.toBeInViewport();
      await toggle.click();
      await row.click();
      await expectAppRoute(page, buildHostWorkspaceRoute(serverId, workspace.workspaceId));
    } finally {
      await workspace.cleanup();
    }
  });

  test("History leaves the compact menu available to reopen the workspace", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const workspace = await seedMockAgentWorkspace({
      repoPrefix: "otto-compact-history-",
      title: "Compact History",
    });
    try {
      await openAgentRoute(page, workspace);
      const menu = page.getByRole("button", { name: "Open menu", exact: true });
      await menu.click();
      await chooseFromPhoneMore(page, "History");
      await expectAppRoute(page, buildSessionsRoute());
      await page.getByTestId("sessions-archive-archived").click();
      await menu.click();
      const serverId = getServerId();
      await page.getByTestId(`sidebar-workspace-row-${serverId}:${workspace.workspaceId}`).click();
      await expectAppRoute(page, buildHostWorkspaceRoute(serverId, workspace.workspaceId));
    } finally {
      await workspace.cleanup();
    }
  });

  test("search finds a message across chats and opens its timeline", async ({ page }) => {
    const workspace = await seedWorkspace({ repoPrefix: "otto-global-chat-search-" });
    const phrase = `apricot${nonce()} orchard`;
    const input = { cwd: workspace.repoPath, workspaceId: workspace.workspaceId };
    try {
      const matching = await createMockIdleAgent(workspace.client, {
        ...input,
        title: "Search target",
      });
      await createMockIdleAgent(workspace.client, { ...input, title: "Unrelated chat" });
      await workspace.client.sendAgentMessage(matching.id, phrase);
      await workspace.client.waitForFinish(matching.id, 20_000);

      await gotoAppShell(page);
      const palette = await openCommandCenter(page);
      await palette.getByTestId("command-center-input").fill(phrase);
      const row = palette
        .getByTestId("command-center-chat-message")
        .filter({ hasText: "Search target" })
        .first();
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(row).toContainText(phrase);
      await row.click();
      await expect(palette).not.toBeVisible();
      const target = page.getByTestId("user-message").filter({ hasText: phrase });
      await expect(target).toBeInViewport({ timeout: 30_000 });
    } finally {
      await workspace.cleanup();
    }
  });

  test("a cancelled archive review keeps the row; confirmation clears only that host's archived record", async ({
    page,
  }) => {
    // Never sweep the shared acceptance daemon; other specs own its archives.
    const host = await startIsolatedHostDaemon(`otto_history_${nonce()}`);
    try {
      const workspace = await seedWorkspace({ port: host.port, repoPrefix: "otto-clear-history-" });
      try {
        const input = { cwd: workspace.repoPath, workspaceId: workspace.workspaceId };
        const archived = await createMockIdleAgent(workspace.client, {
          ...input,
          title: "Archived fixture chat",
        });
        const active = await createMockIdleAgent(workspace.client, {
          ...input,
          title: "Active fixture chat",
        });
        await workspace.client.archiveAgent(archived.id);
        await gotoAppShell(page);
        await addConnectedHostAndReload(page, {
          serverId: host.serverId,
          label: "Archive fixture host",
          port: host.port,
        });
        await openSessions(page);
        await page.getByTestId("sessions-host-filter-trigger").click();
        const option = page.getByTestId(`sessions-host-filter-item-${host.serverId}`);
        await expect(option.getByText(/^\d+(?:\.\d+)? (?:B|KB|MB)$/)).toBeVisible({
          timeout: 30_000,
        });
        await option.click();
        await page.getByTestId("sessions-archive-archived").click();
        await expectSessionRowVisible(page, archived.title);

        const cancelled = await confirmArchive(page, "dismiss");
        expect(cancelled).toContain("Clear 1 archived chat?");
        expect(cancelled).toContain("Archive fixture host");
        expect(cancelled).toContain("provider transcripts stay");
        await expectSessionRowVisible(page, archived.title);

        await confirmArchive(page, "accept");
        await expect(page.getByText(archived.title, { exact: true })).toHaveCount(0, {
          timeout: 30_000,
        });
        await page.getByTestId("sessions-archive-active").click();
        await expectSessionRowVisible(page, active.title);
      } finally {
        await workspace.cleanup();
      }
    } finally {
      await host.close();
    }
  });
});

async function openSessions(page: Page): Promise<void> {
  const sessionsButton = page.getByTestId("sidebar-history");
  await expect(sessionsButton).toBeVisible({ timeout: 30_000 });
  await sessionsButton.click();
  await expectAppRoute(page, buildSessionsRoute(), { timeout: 30_000 });
  await expect(page.getByText("History", { exact: true }).last()).toBeVisible({
    timeout: 30_000,
  });
}

const AGENT_ROW_SELECTOR = '[data-testid^="agent-row-"]';

function getSessionRowByTitle(page: Page, title: string) {
  return page.locator(AGENT_ROW_SELECTOR).filter({ hasText: title }).first();
}

async function expectSessionRowVisible(page: Page, title: string): Promise<void> {
  await expect(getSessionRowByTitle(page, title)).toBeVisible({ timeout: 30_000 });
}
