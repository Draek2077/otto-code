// OTTO(sidebars): exercise the exported renderer with only window state simulated.
import type { Locator, Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { test, expect } from "../../app/e2e/support/fixtures";
import { openSettings } from "../../app/e2e/support/helpers/app";

async function dismissSidebar(page: Page, panel: Locator) {
  const frames = await panel.evaluateHandle((node) => {
    const widths: number[] = [];
    function sample() {
      if (!node.isConnected) return;
      const { left, right } = node.getBoundingClientRect();
      widths.push(Math.max(0, Math.min(innerWidth, right) - Math.max(0, left)));
      requestAnimationFrame(sample);
    }
    sample();
    return widths;
  });
  await page.mouse.move(700, 320);
  await expect(panel).toHaveCount(0);
  const widths = await frames.jsonValue();
  await frames.dispose();
  // Dismissal must never paint the panel back at full width before unmount.
  const rebound = Math.max(0, ...widths.slice(1).map((width, i) => width - widths[i]));
  expect(rebound, `Visible widths during dismissal: ${widths.map(Math.round)}`).toBeLessThan(1);
}

async function dragSplitter(page: Page, panel: Locator, handle: Locator, distance: number) {
  const bounds = await handle.boundingBox();
  if (!bounds) throw new Error("No splitter");
  const before = (await panel.boundingBox())!.width;
  const x = bounds.x + bounds.width / 2;
  await page.mouse.move(x, 350);
  await page.mouse.down();
  await page.mouse.move(x + distance, 350, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(async () => (await panel.boundingBox())?.width ?? 0)
    .toBeGreaterThan(before + 20);
  return (await panel.boundingBox())!.width;
}
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const key = "@otto:app-settings";
    localStorage.setItem(
      key,
      JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), theme: "dark" }),
    );
    window.paseoDesktop = {
      platform: "win32",
      events: { on: () => () => {} },
      invoke: async (command) => {
        if (command === "desktop_get_system_idle_time") return 0;
        if (command === "desktop_daemon_logs") return { logPath: "", contents: "" };
        if (command === "desktop_daemon_status")
          return { status: "stopped", desktopManaged: false };
        if (command === "check_app_update")
          return {
            hasUpdate: false,
            readyToInstall: false,
            downloading: false,
            currentVersion: "0.10.0",
            latestVersion: null,
          };
        return command === "get_desktop_settings"
          ? {
              releaseChannel: "stable",
              daemon: { manageBuiltInDaemon: false, keepRunningAfterQuit: true },
            }
          : null;
      },
      windowChromeMode: "custom-windows",
      window: {
        getCurrentWindow: () => ({
          isFullscreen: async () => sessionStorage.getItem("display") === "full",
          isMaximized: async () => !sessionStorage.getItem("display"),
          onResized: () => () => {},
        }),
      },
    };
  });
});

test("Appearance moves the active workspace actions and remembers the edge setting", async ({
  page,
  withWorkspace,
}, info) => {
  const workspace = await withWorkspace();
  await writeFile(path.join(workspace.repoPath, "local-change.txt"), "pending");
  await workspace.navigateTo();
  const tools = page.getByTestId("sidebar-workspace-tools");
  await expect(tools).toBeVisible();
  await expect(tools.getByTestId("changes-primary-cta")).toBeVisible();
  await page.mouse.move(700, 300);
  await page.screenshot({ path: info.outputPath("workspace-tools.png") });
  await openSettings(page);
  const search = page.getByTestId("settings-search-input");
  await search.fill("sidebarEdgeReveal");
  await expect(
    page.getByTestId("settings-search-result-app-appearance-layout-sidebar-edge-reveal"),
  ).toBeVisible();
  await search.fill("workspaceToolsPlacement");
  await page
    .getByTestId("settings-search-result-app-appearance-layout-workspace-tools")
    .click({ timeout: 5000 });
  const placement = page.getByRole("switch", { name: "Show workspace tools in workspace list" });
  const reveal = page.getByRole("switch", { name: "Reveal sidebars at screen edges" });
  await expect(placement).toBeChecked();
  await expect(reveal).toBeChecked();
  await placement.click();
  await reveal.click();
  await expect(reveal).not.toBeChecked();
  await page.mouse.move(700, 300);
  await expect(page.getByText("Unable to load desktop daemon status.")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("appearance.png") });
  await workspace.navigateTo();
  await expect(page.getByTestId("changes-primary-cta").filter({ visible: true })).toHaveCount(1);
  await expect(tools).toHaveCount(0);
  await page.getByTestId("menu-button").filter({ visible: true }).click();
  await expect(page.getByTestId("changes-primary-cta").filter({ visible: true })).toHaveCount(1);
  await page.mouse.move(0, 300);
  await page.waitForTimeout(600);
  await expect(page.getByTestId("sidebar-peek-left")).toHaveCount(0);
  await page.close();
});

test("both sidebars float over the unchanged workspace, resize, dismiss and pin", async ({
  page,
  withWorkspace,
}, info) => {
  const workspace = await withWorkspace();
  await writeFile(path.join(workspace.repoPath, "local-change.txt"), "pending");
  await workspace.navigateTo();
  const left = page.getByTestId("sidebar-peek-left");
  const right = page.getByTestId("sidebar-peek-right");
  const menu = page.getByTestId("menu-button").filter({ visible: true });
  await menu.click();
  await expect(page.getByTestId("sidebar-footer")).toBeHidden();
  const gitAction = page.getByTestId("changes-primary-cta").filter({ visible: true });
  await expect(gitAction).toHaveCount(0);
  const center = page.getByText("Terminal profiles", { exact: true }).first();
  const before = await center.boundingBox();
  expect(before).toBeTruthy();
  await page.mouse.move(0, 20);
  await page.waitForTimeout(500);
  await expect(left).toHaveCount(0);
  await page.mouse.move(0, 320);
  await expect(left).toBeVisible();
  await expect(
    left.getByTestId("sidebar-workspace-tools").getByTestId("changes-primary-cta"),
  ).toBeVisible();
  await expect(gitAction).toHaveCount(1);
  await expect(left.getByTestId("left-sidebar-resize-handle")).toBeVisible();
  await page.mouse.move(180, 320);
  await page.waitForTimeout(500);
  await expect(left).toBeVisible();
  expect(await center.boundingBox()).toEqual(before);
  const leftWidth = await dragSplitter(
    page,
    left,
    left.getByTestId("left-sidebar-resize-handle"),
    70,
  );
  await page.mouse.move(140, 300);
  await page.screenshot({ path: info.outputPath("left-peek.png") });
  await dismissSidebar(page, left);
  await expect(gitAction).toHaveCount(0);
  await page.mouse.move(1439, 320);
  await expect(right).toBeVisible();
  await expect(right.getByTestId("workspace-explorer-sidebar")).toBeVisible();
  await page.mouse.move(1300, 320);
  await page.waitForTimeout(500);
  await expect(right).toBeVisible();
  expect(await center.boundingBox()).toEqual(before);
  await right.getByTestId("workspace-tab-files").click({ timeout: 5000 });
  await expect(right.getByTestId("workspace-tab-files")).toHaveAttribute("aria-selected", "true");
  await expect(right).toBeVisible();
  const rightWidth = await dragSplitter(
    page,
    right,
    right.getByTestId("workspace-explorer-sidebar-resize-handle").getByRole("separator"),
    -72,
  );
  await page.mouse.move(1260, 300);
  await page.screenshot({ path: info.outputPath("right-peek.png") });
  await dismissSidebar(page, right);
  await expect(page.getByTestId("workspace-explorer-sidebar")).toBeHidden();
  await page.mouse.move(1439, 320);
  await expect.poll(async () => (await right.boundingBox())?.width).toBe(rightWidth);
  const toggle = page.getByTestId("workspace-explorer-toggle").filter({ visible: true });
  await expect(toggle).toHaveCount(1);
  await toggle.click();
  await expect(right).toHaveCount(0);
  await expect(page.getByTestId("workspace-explorer-sidebar")).toBeVisible();
  await page.mouse.move(0, 320);
  await expect.poll(async () => (await left.boundingBox())?.width).toBe(leftWidth);
  await left.getByTestId("menu-button").click({ timeout: 5000 });
  await expect(left).toHaveCount(0);
  await expect(page.getByTestId("sidebar-footer")).toBeVisible();
  await expect(
    page.getByTestId("sidebar-workspace-tools").getByTestId("changes-primary-cta"),
  ).toBeVisible();
  // Collapse the pinned panels again, then release workspace subscriptions
  // before the Windows fixture removes the temporary repository.
  await toggle.click();
  await expect(page.getByTestId("workspace-explorer-sidebar")).toBeHidden();
  await menu.click();
  await expect(page.getByTestId("sidebar-footer")).toBeHidden();
  await expect(gitAction).toHaveCount(0);
  await page.close();
});

test("edge reveal stays off in a restored window and works in full screen", async ({
  page,
  withWorkspace,
}) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("display")) sessionStorage.setItem("display", "windowed");
  });
  const workspace = await withWorkspace();
  await workspace.navigateTo();
  const right = page.getByTestId("sidebar-peek-right");
  await page.mouse.move(1439, 300);
  await page.waitForTimeout(600);
  await expect(right).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem("display", "full"));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.move(700, 300);
  await page.reload();
  await expect(
    page.getByTestId("workspace-explorer-toggle").filter({ visible: true }),
  ).toBeVisible();
  await page.mouse.move(1439, 300);
  await expect(right).toBeVisible();
  await expect(right.getByTestId("workspace-explorer-toggle")).toBeVisible();
  expect(await right.evaluate((panel) => panel.getAnimations().length)).toBe(0);
  await page.mouse.move(700, 300);
  await expect(right).toHaveCount(0);
  await page.close();
});
