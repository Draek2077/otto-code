import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "../support/fixtures";
import { runWorkspaceActionFromCommandCenter } from "../support/helpers/command-center-workspace-actions";
import { clickNewChat, gotoWorkspace } from "../support/helpers/launcher";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import { waitForWorkspaceTabsVisible } from "../support/helpers/workspace-tabs";

// OTTO(workspace-tabs): include the Preview action in the pane toolbar.
test.use({ e2eDaemonConfig: { pluginsEnabled: true } });

function visible(page: Page, testId: string): Locator {
  return page.getByTestId(testId).filter({ visible: true });
}

function panes(page: Page): Locator {
  return page.locator('[data-testid^="workspace-pane-"]').filter({ visible: true });
}

function splitDividers(page: Page): Locator {
  return visible(page, "workspace-split-resize-handle");
}

async function openSplitWorkspace(
  page: Page,
  repoPrefix: string,
  split: "Split pane right" | "Split pane down",
): Promise<SeededWorkspace> {
  await page.setViewportSize({ width: 1600, height: 900 });
  const workspace = await seedWorkspace({ repoPrefix });
  await gotoWorkspace(page, workspace.workspaceId);
  await waitForWorkspaceTabsVisible(page);
  await clickNewChat(page);
  await expect(visible(page, "workspace-header-title")).toHaveCount(1);
  await runWorkspaceActionFromCommandCenter(page, split);
  await expect(splitDividers(page)).toHaveCount(1);
  await expect(panes(page)).toHaveCount(2);
  return workspace;
}

async function expectOneSharedWorkspaceHeader(page: Page): Promise<void> {
  await expect(visible(page, "workspace-header-title")).toHaveCount(1);
  await expect(visible(page, "workspace-header-menu-trigger")).toHaveCount(1);
  await expect(panes(page).getByTestId("workspace-header-title")).toHaveCount(0);
  await expect(panes(page).getByTestId("workspace-header-menu-trigger")).toHaveCount(0);
}

/** The tab counter belongs to the single-pane layout: split panes always show their rails. */
async function expectPanesKeepTabRails(page: Page): Promise<void> {
  for (const pane of await panes(page).all()) {
    await expect(pane.getByTestId("workspace-tabs-row")).toBeVisible();
  }
  await expect(visible(page, "workspace-tab-switcher-trigger")).toHaveCount(0);
}

async function dragDivider(divider: Locator, deltaX: number): Promise<void> {
  const page = divider.page();
  const box = await divider.boundingBox();
  if (!box) throw new Error("Divider has no bounding box");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + deltaX, y, { steps: 8 });
  await page.mouse.up();
}

// OTTO(workspace-tabs): the tab must reach the pane and keep its outline when the close action appears.
async function expectPanelJoin(rail: Locator, selected: Locator, vertical: boolean) {
  await selected.hover();
  const chrome = rail.getByTestId("workspace-tab-chrome");
  await expect(chrome).toHaveCSS("background-image", /linear-gradient/);
  await expect(chrome).toHaveCSS("border-right-width", vertical ? "0px" : "1px");
  await expect(chrome).toHaveCSS("border-bottom-width", vertical ? "1px" : "0px");
  await expect(chrome).toHaveCSS("border-bottom-right-radius", "0px");
  const tabBox = (await chrome.boundingBox())!;
  const railBox = (await rail.boundingBox())!;
  const edge = (box: typeof tabBox) => (vertical ? box.x + box.width : box.y + box.height);
  expect(Math.abs(edge(railBox) - edge(tabBox))).toBeLessThan(1);
  const close = rail.locator('[data-testid*="-close-"]').first();
  await expect(close).toBeVisible();
  const overlay = (await close.locator("..").boundingBox())!;
  expect(overlay.y).toBeGreaterThan(tabBox.y);
  expect(overlay.y + overlay.height).toBeLessThan(tabBox.y + tabBox.height);
  expect(overlay.x + overlay.width).toBeLessThan(tabBox.x + tabBox.width);
}

// OTTO(tab-orientation): fresh desktop panes start vertical. Width is a device
// preference, while switching to a row changes only the selected pane.
test("vertical rails remember their width and each pane keeps its own tab orientation", async ({
  page,
}) => {
  const workspace = await openSplitWorkspace(page, "split-tabs-orientation-", "Split pane down");
  try {
    const main = visible(page, "workspace-pane-main");
    const other = panes(page).last();
    const mainRail = main.getByTestId("workspace-tabs-rail");
    const otherRail = other.getByTestId("workspace-tabs-rail");
    const row = main.getByTestId("workspace-tabs-row");
    const toggle = main.getByTestId("workspace-tab-orientation-toggle");
    const width = (rail: Locator) =>
      rail.evaluate((element) => Math.round(element.getBoundingClientRect().width));
    await expect(mainRail).toBeVisible();
    await expect(otherRail).toBeVisible();
    await expect(row).toBeHidden();
    const selected = main.locator('[data-testid^="workspace-tab-"][aria-selected="true"]');
    await expect(selected).toBeVisible();
    const tabId = await selected.getAttribute("data-testid");
    await expectPanelJoin(mainRail, selected, true);

    await toggle.click();
    await expect(row).toBeVisible();
    await expect(mainRail).toBeHidden();
    await expect(selected).toHaveAttribute("data-testid", tabId!);
    await expectPanelJoin(row, selected, false);
    const rowBox = (await row.boundingBox())!;
    const toggleBox = (await toggle.boundingBox())!;
    const firstTab = (await selected.boundingBox())!;
    const add = row.getByTestId("workspace-new-tab-button");
    await add.hover();
    const addBox = (await add.boundingBox())!;
    const middle = (box: typeof firstTab) => box.y + box.height / 2;
    const maximize = (await row.getByTestId("workspace-maximize-pane").boundingBox())!;
    expect(Math.abs(middle(addBox) - middle(rowBox))).toBeLessThan(1);
    expect(Math.abs(middle(addBox) - middle(maximize))).toBeLessThan(1);
    expect(addBox.width).toBe(maximize.width);
    expect(addBox.height).toBe(maximize.height);
    expect(addBox.y + addBox.height).toBeLessThan(rowBox.y + rowBox.height);
    expect(toggleBox.x - rowBox.x).toBe(4);
    expect(firstTab.x - (toggleBox.x + toggleBox.width)).toBe(4);
    await expect(otherRail).toBeVisible();
    const divider = other.getByTestId("workspace-tabs-rail-splitter");
    await expect(divider).toBeVisible();
    const before = await width(otherRail);
    expect(before).toBeGreaterThanOrEqual(180);
    expect(before).toBeLessThanOrEqual(450);
    const direction = before > 320 ? -1 : 1;
    await dragDivider(divider, direction * 64);
    await expect
      .poll(async () => direction * ((await width(otherRail)) - before))
      .toBeGreaterThan(24);
    const resized = await width(otherRail);
    expect(Math.abs(resized - before - direction * 64)).toBeLessThanOrEqual(1);
    await expect
      .poll(() =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem("@otto:app-settings") ?? "{}").verticalTabRailWidth,
        ),
      )
      .toBe(resized);

    await page.reload();
    await expect(panes(page)).toHaveCount(2, { timeout: 30_000 });
    await expect(row).toBeVisible();
    await expect(mainRail).toBeHidden();
    await expect(otherRail).toBeVisible();
    await expect.poll(() => width(otherRail)).toBe(resized);
    await toggle.click();
    await expect(row).toBeHidden();
    await expect(mainRail).toBeVisible();
    await expect.poll(() => width(mainRail)).toBe(resized);
    await divider.dblclick();
    await expect.poll(() => width(otherRail)).toBe(before);
    await expectOneSharedWorkspaceHeader(page);
  } finally {
    await workspace.cleanup();
  }
});

// OTTO(workspace-tabs): the two buttons keep their order when the tab strip overflows.
test("New tab stays left of Preview when it docks", async ({ page }) => {
  const workspace = await openSplitWorkspace(page, "split-preview-", "Split pane right");
  try {
    const main = visible(page, "workspace-pane-main");
    await main.getByTestId("workspace-tab-orientation-toggle").click();
    const row = main.getByTestId("workspace-tabs-row");
    const preview = row.getByTestId("workspace-preview-menu");
    const add = row.getByTestId("workspace-new-tab-button");
    const inline = row.getByTestId("workspace-tabs-scroll").getByTestId("workspace-new-tab-button");
    await expect(preview).toBeVisible();
    await expect(inline).toBeVisible();
    const checkOrder = async () => {
      await expect(add).toBeVisible();
      const plus = (await add.boundingBox())!;
      const play = (await preview.boundingBox())!;
      expect(plus.x + plus.width).toBeLessThanOrEqual(play.x + 0.5);
      expect(plus.width).toBe(play.width);
      expect(plus.height).toBe(play.height);
      expect(Math.abs(plus.y - play.y)).toBeLessThan(1);
      return play.x - (plus.x + plus.width);
    };
    await checkOrder();
    for (let i = 0; i < 12 && (await inline.isVisible()); i++) await clickNewChat(page);
    await expect(inline).toHaveCount(0);
    expect(await checkOrder()).toBeLessThanOrEqual(2);
  } finally {
    await workspace.cleanup();
  }
});
test.describe("Workspace header with split panes", () => {
  // OTTO(tab-orientation): exercise the original horizontal layout explicitly.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (window.top !== window) return;
      const key = "@otto:app-settings";
      const previous = JSON.parse(localStorage.getItem(key) ?? "{}");
      localStorage.setItem(
        key,
        JSON.stringify({ ...previous, defaultTabOrientation: "horizontal" }),
      );
    });
  });

  test("side-by-side panes share a header through resizing and closing", async ({ page }) => {
    const workspace = await openSplitWorkspace(page, "split-header-wide-", "Split pane right");
    try {
      await test.step("Wide panes share a header and keep their tab rails", async () => {
        await expectOneSharedWorkspaceHeader(page);
        await expectPanesKeepTabRails(page);
      });

      await test.step("A narrow pane keeps its rail beside a wide pane", async () => {
        await dragDivider(splitDividers(page), -300);
        const [left, right] = await panes(page).all();
        const leftBox = await left.boundingBox();
        const rightBox = await right.boundingBox();
        expect(leftBox!.width).toBeLessThan(500);
        expect(rightBox!.width).toBeGreaterThan(500);
        await expectPanesKeepTabRails(page);
        await expectOneSharedWorkspaceHeader(page);
      });

      await test.step("A narrow viewport keeps the shared header and both rails", async () => {
        await dragDivider(splitDividers(page), 300);
        await page.setViewportSize({ width: 760, height: 900 });
        await expectPanesKeepTabRails(page);
        await expectOneSharedWorkspaceHeader(page);
      });

      await test.step("Closing the split restores the compact single-pane header", async () => {
        await page.setViewportSize({ width: 1600, height: 900 });
        const [, emptyPane] = await panes(page).all();
        const emptyPaneRail = emptyPane.getByTestId("workspace-tabs-row");
        // OTTO(tab-orientation): only the actual tab, never its adjacent orientation button.
        await emptyPaneRail
          .locator('[data-testid^="workspace-tab-"][aria-selected="true"]')
          .hover();
        await emptyPaneRail.locator('[data-testid*="-close-"]').first().click();
        await expect(splitDividers(page)).toHaveCount(0);
        await expect(visible(page, "workspace-header-title")).toHaveCount(1);
        await page.setViewportSize({ width: 760, height: 900 });
        await expect(visible(page, "workspace-tabs-row")).toHaveCount(0);
        await expect(visible(page, "workspace-tab-switcher-trigger")).toHaveCount(1);
        await expect(visible(page, "workspace-header-title")).toHaveCount(1);
      });
    } finally {
      await workspace.cleanup();
    }
  });

  test("stacked panes share one header", async ({ page }) => {
    const workspace = await openSplitWorkspace(page, "split-header-stacked-", "Split pane down");
    try {
      await expectOneSharedWorkspaceHeader(page);
      await expectPanesKeepTabRails(page);
    } finally {
      await workspace.cleanup();
    }
  });
});
