import { expect, test } from "../support/fixtures";
import { gotoAppShell, openSettings } from "../support/helpers/app";
import { selectInstalledTab } from "../support/helpers/plugin-gallery";
import { getServerId } from "../support/helpers/server-id";
import { expectSettingsHeader, openHostSection } from "../support/helpers/settings";

test.use({ e2eDaemonConfig: { pluginsEnabled: false } });

test("Otto features stay available with extensions off, including after a legacy decline", async ({
  page,
}, testInfo) => {
  const serverId = getServerId();
  await gotoAppShell(page);
  await openSettings(page);
  const connectors = page.getByTestId("settings-host-section-connectors");
  await expect(connectors).toBeVisible();
  await expect(page.getByTestId("plugin-execution-approval")).toHaveCount(0);
  await openHostSection(page, serverId, "plugins");
  await expectSettingsHeader(page, "Extensions");
  await selectInstalledTab(page);
  await expect(page.getByTestId("plugins-off")).toContainText("Built-in Otto features stay on.");
  await expect(page.getByTestId("plugin-installed-list")).toContainText("No extensions configured");
  await page.screenshot({ path: testInfo.outputPath("extensions-off.png") });

  await page.evaluate((id) => {
    localStorage.setItem(
      "@otto:plugin-execution-approvals",
      JSON.stringify({ [id]: { "otto-integrations": "declined" } }),
    );
  }, serverId);
  await page.reload();
  await connectors.click();
  await expect(page.getByRole("button", { name: "Add connector", exact: true })).toBeVisible();
  await expect(page.getByTestId("plugin-execution-approval")).toHaveCount(0);
});
