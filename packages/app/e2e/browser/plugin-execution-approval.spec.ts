import path from "node:path";
import { expect, test } from "../support/fixtures";
import { gotoAppShell, openSettings } from "../support/helpers/app";
import { openHostSection } from "../support/helpers/settings";
import { getServerId } from "../support/helpers/server-id";
import { waitForSettledPosition } from "../support/helpers/sheet-layout";
import { openPluginPage, openPluginPageActions } from "../support/helpers/plugin-gallery";
import {
  allowPluginExecution,
  cancelPluginExecutionBypassConfirm,
  confirmPluginExecutionBypass,
  declinePluginExecution,
  expectPluginReview,
  reviewToggle,
  selectReviewPlugin,
  expectExecutedPluginMarkers,
  expectExecutedPluginMarkersContain,
  expectPluginApprovalPrompt,
  expectPluginExecutionBypass,
  getExecutedPluginMarkers,
  openPluginExecutionBypassConfirm,
  pluginApprovalSheet,
  pluginExecutionBypassConfirmModal,
  pluginExecutionBypassSwitch,
  reloadKeepingPersistedState,
  setPluginExecutionBypass,
  withInstalledClientPlugins,
  type ClientProbePluginSpec,
} from "../support/helpers/plugin-execution-approval";

// OTTO(plugin-review): keep screenshots inside the isolated Playwright output.

const ALPHA: ClientProbePluginSpec = {
  id: "alpha-probe",
  name: "Alpha Probe",
  sidebarTitle: "Alpha Probe",
  markerKey: "alpha-probe",
};

const BETA: ClientProbePluginSpec = {
  id: "beta-probe",
  name: "Beta Probe",
  sidebarTitle: "Beta Probe",
  markerKey: "beta-probe",
};

const GAMMA: ClientProbePluginSpec = {
  id: "gamma-probe",
  name: "Gamma Probe",
  sidebarTitle: "Gamma Probe",
  markerKey: "gamma-probe",
};

test("reviews stacked client plugins together before evaluating them, holds layout steady, persists decisions, and lets settings allow or block them", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const artifacts = test.info().outputDir;

  await withInstalledClientPlugins([ALPHA, BETA, GAMMA], async () => {
    await gotoAppShell(page);

    await test.step("no client plugin executes before user approval", async () => {
      await expectPluginReview(page, [ALPHA.id, BETA.id, GAMMA.id]);
      await expect(page.getByTestId("plugin-execution-approval-host")).toContainText(getServerId());
      const review = page.getByTestId("plugin-execution-approval-batch");
      await expect(review).toContainText("unsandboxed");
      await expect(review).toContainText("Unselected extensions will be blocked on this device");
      expect(await getExecutedPluginMarkers(page)).toEqual([]);
      for (const probe of [ALPHA, BETA, GAMMA]) {
        await expect(page.getByTestId("plugin-sidebar-" + probe.id + "-main")).toHaveCount(0);
      }
      await page.screenshot({ path: path.join(artifacts, "02-after-review-opens.png") });
    });

    await test.step("toggles keep buttons steady and do not run code before confirmation", async () => {
      const allowButton = page.getByTestId("plugin-execution-approval-allow-selected");
      const declineButton = page.getByTestId("plugin-execution-approval-block-listed");
      await waitForSettledPosition(pluginApprovalSheet(page));
      const beforeAllow = await allowButton.boundingBox();
      const beforeDecline = await declineButton.boundingBox();
      expect(beforeAllow).not.toBeNull();
      expect(beforeDecline).not.toBeNull();
      await selectReviewPlugin(page, ALPHA.id);
      await selectReviewPlugin(page, GAMMA.id);
      await expect(reviewToggle(page, BETA.id)).toHaveAttribute("aria-checked", "false");
      expect(await getExecutedPluginMarkers(page)).toEqual([]);
      expect(await allowButton.boundingBox()).toEqual(beforeAllow);
      expect(await declineButton.boundingBox()).toEqual(beforeDecline);
      await page.screenshot({ path: path.join(artifacts, "03-after-selection.png") });
    });

    await test.step("confirming approves the selected plugins and blocks the other one", async () => {
      await page.getByTestId("plugin-execution-approval-allow-selected").click();
      await expect(pluginApprovalSheet(page)).toHaveCount(0);
      await expectExecutedPluginMarkers(page, [ALPHA.markerKey, GAMMA.markerKey]);
      await expect(page.getByText(ALPHA.sidebarTitle, { exact: true })).toBeVisible();
      await expect(page.getByText(GAMMA.sidebarTitle, { exact: true })).toBeVisible();
      await expect(page.getByText(BETA.sidebarTitle, { exact: true })).toHaveCount(0);
      await page.screenshot({
        path: path.join(artifacts, "04-after-settled-approved-and-declined.png"),
      });
    });

    await test.step("reloading keeps approved plugins active and declined blocked without re-prompting", async () => {
      await reloadKeepingPersistedState(page);
      await expect(page.getByText(ALPHA.sidebarTitle, { exact: true })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByText(GAMMA.sidebarTitle, { exact: true })).toBeVisible();
      await expect(pluginApprovalSheet(page)).toHaveCount(0);
      expect(await getExecutedPluginMarkers(page)).toEqual([ALPHA.markerKey, GAMMA.markerKey]);
      await expect(page.getByText(BETA.sidebarTitle, { exact: true })).toHaveCount(0);
    });

    await test.step("settings surfaces the declined plugin and lets the user allow or block it", async () => {
      await openSettings(page);
      await openHostSection(page, getServerId(), "plugins");
      await expect(page.getByTestId(`plugin-row-${BETA.id}`)).toContainText("blocked");
      await openPluginPage(page, BETA.name, BETA.id);
      await expect(page.getByTestId("plugin-client-blocked-alert")).toBeVisible();
      await page.screenshot({ path: path.join(artifacts, "05-after-settings-blocked-plugin.png") });

      await page.getByTestId("plugin-client-execution-allow").click();
      await expect(page.getByTestId("plugin-client-blocked-alert")).toHaveCount(0);
      await expectExecutedPluginMarkersContain(page, BETA.markerKey);

      await openPluginPageActions(page, BETA.name);
      await page.getByRole("menuitem", { name: "Block on this device", exact: true }).click();
      await expect(page.getByTestId("plugin-client-blocked-alert")).toBeVisible();
    });
  });
});

test("presents the queued approval bottom sheet cleanly on compact viewports and closes cleanly on dismiss", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const artifacts = test.info().outputDir;

  await withInstalledClientPlugins([ALPHA, BETA], async ({ install }) => {
    await gotoAppShell(page);
    await test.step("shows the unchecked review and reachable actions in a compact sheet", async () => {
      await expectPluginReview(page, [ALPHA.id, BETA.id]);
      await waitForSettledPosition(pluginApprovalSheet(page));
      expect(await getExecutedPluginMarkers(page)).toEqual([]);
      for (const action of ["allow-selected", "block-listed"]) {
        await expect(page.getByTestId("plugin-execution-approval-" + action)).toBeInViewport({
          ratio: 1,
        });
      }
      await page.screenshot({ path: path.join(artifacts, "06-after-compact-review.png") });
    });
    await test.step("closing declines every pending item, including a toggled choice", async () => {
      await selectReviewPlugin(page, ALPHA.id);
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await expect(pluginApprovalSheet(page)).toHaveCount(0);
      expect(await getExecutedPluginMarkers(page)).toEqual([]);
    });
    await test.step("a newly installed plugin still needs its own explicit approval", async () => {
      await install(GAMMA);
      await expectPluginApprovalPrompt(page, { pluginId: GAMMA.id });
      expect(await getExecutedPluginMarkers(page)).toEqual([]);
      await allowPluginExecution(page);
      await expect(pluginApprovalSheet(page)).toHaveCount(0);
      await expectExecutedPluginMarkers(page, [GAMMA.markerKey]);
    });
  });
});

test("lets Settings -> General toggle bypass client plugin approval, persists across reload, and restores prompting when turned off", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const artifacts = test.info().outputDir;

  await withInstalledClientPlugins([ALPHA, BETA], async ({ install }) => {
    await gotoAppShell(page);

    await test.step("approve one plugin and decline the other before opening Settings -> General", async () => {
      await expectPluginReview(page, [ALPHA.id, BETA.id]);
      await selectReviewPlugin(page, ALPHA.id);
      await page.getByTestId("plugin-execution-approval-allow-selected").click();
      await expect(pluginApprovalSheet(page)).toHaveCount(0);
      await expectExecutedPluginMarkers(page, [ALPHA.markerKey]);
    });

    await test.step("General settings shows the minimal bypass toggle off by default", async () => {
      await openSettings(page);
      const row = page.getByTestId("settings-plugin-execution-bypass-row");
      await expect(row).toBeVisible();
      await expect(row).toContainText("Run extensions without asking");
      await expect(row).not.toContainText("Unsafe");
      await expect(row).toContainText(
        "Any connected host can run extension code inside Otto and reach your other hosts",
      );
      await expectPluginExecutionBypass(page, false);
      await page.screenshot({
        path: path.join(artifacts, "settings-general-plugin-bypass-off-desktop.png"),
      });
    });

    await test.step("turning bypass on requires confirmation and canceling keeps it off", async () => {
      await openPluginExecutionBypassConfirm(page);
      const modal = pluginExecutionBypassConfirmModal(page);
      await expect(modal).toContainText("Run extensions without asking?");
      await expect(modal).toContainText(
        "Any connected host can run extension code inside Otto and reach your other connected hosts.",
      );
      await expectPluginExecutionBypass(page, false);
      await expect(modal.getByRole("dialog")).toHaveCSS("opacity", "1");
      await page.screenshot({
        path: path.join(artifacts, "settings-general-plugin-bypass-confirm-desktop.png"),
      });

      await cancelPluginExecutionBypassConfirm(page);
      expect(await getExecutedPluginMarkers(page)).toEqual([ALPHA.markerKey]);
    });

    await test.step("confirming turns bypass on and runs declined and newly installed plugins without prompting", async () => {
      await openPluginExecutionBypassConfirm(page);
      await confirmPluginExecutionBypass(page);
      await expectExecutedPluginMarkersContain(page, BETA.markerKey);
      await expect(pluginApprovalSheet(page)).toHaveCount(0);

      await install(GAMMA);
      await expectExecutedPluginMarkersContain(page, GAMMA.markerKey);
      await expect(pluginApprovalSheet(page)).toHaveCount(0);
      // Let the 180ms switch track animation settle before capturing the ON screenshot.
      await page.waitForTimeout(300);
      await page.screenshot({
        path: path.join(artifacts, "settings-general-plugin-bypass-on-desktop.png"),
      });
    });

    await test.step("reloading preserves bypass on and runs all plugins without prompting", async () => {
      await reloadKeepingPersistedState(page);
      await expectPluginExecutionBypass(page, true);
      await expectExecutedPluginMarkersContain(page, ALPHA.markerKey);
      await expectExecutedPluginMarkersContain(page, BETA.markerKey);
      await expectExecutedPluginMarkersContain(page, GAMMA.markerKey);
      await expect(pluginApprovalSheet(page)).toHaveCount(0);
    });

    await test.step("turning bypass off needs no confirmation, restores prompting for unreviewed plugins, and persists across reload", async () => {
      await setPluginExecutionBypass(page, false);
      await expectPluginApprovalPrompt(page, { pluginId: GAMMA.id });
      await declinePluginExecution(page);
      await expect(pluginApprovalSheet(page)).toHaveCount(0);

      await reloadKeepingPersistedState(page);
      await expectPluginExecutionBypass(page, false);
      await expect(pluginApprovalSheet(page)).toHaveCount(0);
      await expectExecutedPluginMarkers(page, [ALPHA.markerKey]);
    });

    await test.step("compact mobile viewport renders the General toggle and confirm sheet cleanly", async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      const row = page.getByTestId("settings-plugin-execution-bypass-row");
      const toggle = pluginExecutionBypassSwitch(page);
      await expect(row).toBeVisible();
      await expect(toggle).toBeVisible();
      const rowBox = await row.boundingBox();
      const toggleBox = await toggle.boundingBox();
      expect(rowBox).not.toBeNull();
      expect(toggleBox).not.toBeNull();
      expect(toggleBox!.x + toggleBox!.width).toBeLessThanOrEqual(390);
      await page.screenshot({
        path: path.join(artifacts, "settings-general-plugin-bypass-compact.png"),
      });

      await openPluginExecutionBypassConfirm(page);
      await waitForSettledPosition(pluginExecutionBypassConfirmModal(page));
      await page.screenshot({
        path: path.join(artifacts, "settings-general-plugin-bypass-confirm-compact.png"),
      });
      await cancelPluginExecutionBypassConfirm(page);
    });
  });
});
