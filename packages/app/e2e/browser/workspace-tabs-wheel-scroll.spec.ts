import { expect } from "@playwright/test";
import { test } from "../support/fixtures";
import {
  createWorkspaceTabs,
  expectSelectedWorkspaceTabInView,
  openWorkspaceTabTarget,
  selectFirstWorkspaceTab,
  switchWorkspaceTab,
} from "../support/helpers/workspace-tabs-wheel-scroll";
import {
  panWorkspaceTabsWithWheel,
  WORKSPACE_TAB_SELECTOR,
  WORKSPACE_TAB_STRIP,
} from "../support/helpers/workspace-tabs";

test("pans overflowing workspace tabs and reveals the active tab as it changes", async ({
  page,
  withWorkspace,
}) => {
  const workspace = await withWorkspace({ prefix: "workspace-tabs-wheel-" });
  await page.setViewportSize({ width: 1100, height: 800 });
  await workspace.navigateTo();
  // OTTO(workspace-tabs): Exercise both the top row and the left rail.
  // This scenario verifies wheel translation to horizontal scrolling in the main pane.
  const main = page.getByTestId("workspace-pane-main").filter({ visible: true }).first();
  await expect(main.getByTestId(WORKSPACE_TAB_STRIP)).toBeVisible();
  if (await main.getByTestId("workspace-tabs-rail").isVisible()) {
    await main.getByTestId("workspace-tab-orientation-toggle").click();
  }
  await expect(main.getByTestId("workspace-tabs-row")).toBeVisible();
  await openWorkspaceTabTarget(page, "Diff");

  await test.step("reveal a new tab and the draft that replaces it", async () => {
    await createWorkspaceTabs(page, 15);
    await expectSelectedWorkspaceTabInView(page, { index: 15, count: 16, label: "New tab" });
    await openWorkspaceTabTarget(page, "Agent");
    await expectSelectedWorkspaceTabInView(page, { index: 15, count: 16, label: "New Agent" });
  });

  await test.step("pan the overflowing strip to both ends with the mouse wheel", async () => {
    await panWorkspaceTabsWithWheel(page);
  });

  await test.step("wrap from Diff to New Agent and back", async () => {
    await selectFirstWorkspaceTab(page);
    await switchWorkspaceTab(page, "previous");
    await expectSelectedWorkspaceTabInView(page, { index: 15, count: 16, label: "New Agent" });
    await switchWorkspaceTab(page, "next");
    await expectSelectedWorkspaceTabInView(page, { index: 0, count: 16, label: "Diff" });
  });

  await test.step("step forward past the right edge of the strip", async () => {
    await switchWorkspaceTab(page, "next", 8);
    await expectSelectedWorkspaceTabInView(page, { index: 8, count: 16, label: "New tab" });
  });

  await test.step("reveal a new tab in a narrower desktop window", async () => {
    await page.setViewportSize({ width: 860, height: 800 });
    await createWorkspaceTabs(page, 1);
    await expectSelectedWorkspaceTabInView(page, { index: 16, count: 17, label: "New tab" });
  });
});

test("vertical tabs keep the selected tab in view while wrapping in a long list", async ({
  page,
  withWorkspace,
}) => {
  const workspace = await withWorkspace({ prefix: "workspace-tabs-rail-" });
  await page.setViewportSize({ width: 1280, height: 500 });
  await workspace.navigateTo();
  const rail = page.getByTestId("workspace-pane-main").getByTestId("workspace-tabs-rail");
  await expect(rail).toBeVisible();
  await openWorkspaceTabTarget(page, "Diff");
  await createWorkspaceTabs(page, 15);
  const tabs = rail.locator(WORKSPACE_TAB_SELECTOR);
  await expect(tabs).toHaveCount(16);
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await expect(tabs.last()).toBeInViewport({ ratio: 0.99 });
  await expect(tabs.first()).not.toBeInViewport();
  await switchWorkspaceTab(page, "next");
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect(tabs.first()).toBeInViewport({ ratio: 0.99 });
  await switchWorkspaceTab(page, "previous");
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await expect(tabs.last()).toBeInViewport({ ratio: 0.99 });
});
