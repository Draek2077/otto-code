// OTTO(storage): browser fixtures seed the physical Otto storage keys.
import { expect, test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import { openSettingsSection } from "../support/helpers/settings";
import { releasedDarkPalettes, releasedLightPalettes } from "../../src/otto/appearance/palettes";

test("restores every released light and dark palette through the appearance picker", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  await page.goto("/settings");
  await openSettingsSection(page, "appearance");
  const released = [
    { name: "daylight", label: "Daylight", palette: releasedLightPalettes.daylight },
    { name: "meadow", label: "Meadow", palette: releasedLightPalettes.meadow },
    { name: "terracotta", label: "Terracotta", palette: releasedLightPalettes.terracotta },
    { name: "horizon", label: "Horizon", palette: releasedLightPalettes.horizon },
    { name: "powder", label: "Powder", palette: releasedLightPalettes.powder },
    { name: "pastel", label: "Sherbet", palette: releasedLightPalettes.pastel },
    { name: "ivory", label: "Ivory", palette: releasedLightPalettes.ivory },
    { name: "twilight", label: "Twilight", palette: releasedDarkPalettes.twilight },
    { name: "evergreen", label: "Evergreen", palette: releasedDarkPalettes.evergreen },
    { name: "zinc", label: "Graphite", palette: releasedDarkPalettes.zinc },
    { name: "midnight", label: "Nightfall", palette: releasedDarkPalettes.midnight },
    { name: "claude", label: "Ember", palette: releasedDarkPalettes.claude },
    { name: "ghostty", label: "Slate", palette: releasedDarkPalettes.ghostty },
    { name: "cyberpunk", label: "Neotokyo", palette: releasedDarkPalettes.cyberpunk },
    { name: "obsidian", label: "Obsidian", palette: releasedDarkPalettes.obsidian },
  ];
  for (const theme of released) {
    await page.getByLabel(/^Theme: /).click();
    const item = page.getByRole("menuitem", { name: theme.label, exact: true });
    const swatch = (
      theme.name === "ivory" || theme.name === "obsidian"
        ? theme.palette.surface0
        : theme.palette.accent
    )
      .slice(1)
      .match(/../g)!
      .map((value) => parseInt(value, 16));
    await expect(item.getByTestId(`theme-swatch-${theme.name}`)).toHaveCSS(
      "background-color",
      `rgb(${swatch.join(", ")})`,
    );
    await item.click();
    await expect(page.getByLabel(`Theme: ${theme.label}`, { exact: true })).toBeVisible();
    const channels = theme.palette.surfaceSidebar
      .slice(1)
      .match(/../g)!
      .map((value) => parseInt(value, 16));
    await expect(page.getByTestId("settings-sidebar")).toHaveCSS(
      "background-color",
      `rgb(${channels.join(", ")})`,
    );
    await expect
      .poll(() =>
        page.evaluate(() => JSON.parse(localStorage.getItem("@otto:app-settings") ?? "{}").theme),
      )
      .toBe(theme.name);
  }
  await page.reload();
  await expect(page.getByLabel("Theme: Obsidian", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("restored-obsidian-theme.png") });
});

test("keyboard focus follows the selected theme accent", async ({ page }, info) => {
  await page.goto("/settings");
  await openSettingsSection(page, "appearance");
  for (const [label, color] of [
    ["Slate", "rgb(107, 166, 255)"],
    ["Ember", "rgb(242, 102, 47)"],
  ]) {
    await page.getByLabel(/^Theme: /).click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
    const trigger = page.getByLabel(`Theme: ${label}`, { exact: true });
    await page.keyboard.press("Tab");
    await trigger.focus();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveCSS("outline-color", color);
    await expect(trigger).toHaveCSS("outline-offset", "-2px");
    await page.screenshot({ path: info.outputPath(`focus-${label}.png`) });
  }
});

test("shows monochrome swatches and omits retired Pure black", async ({ page }, testInfo) => {
  await page.goto("/settings");
  await expect(page.getByTestId("settings-sidebar")).toBeVisible();
  await openSettingsSection(page, "appearance");

  const themeTrigger = page.getByLabel("Theme: System", { exact: true });
  await themeTrigger.click();
  await expect(page.getByRole("menuitem", { name: "Pure black", exact: true })).toHaveCount(0);
  await expect(page.getByTestId("theme-swatch-ivory")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
  await expect(page.getByTestId("theme-swatch-obsidian")).toHaveCSS(
    "background-color",
    "rgb(18, 18, 18)",
  );
  await page.screenshot({
    path: testInfo.outputPath("appearance-theme-picker.png"),
    fullPage: true,
  });
});

test("keeps the selected workspace visible in Light", async ({ page }, testInfo) => {
  const workspace = await seedWorkspace({
    repoPrefix: "light-selected-workspace-",
    title: "Selected workspace",
  });

  try {
    await page.addInitScript(() => {
      localStorage.setItem("@otto:app-settings", JSON.stringify({ theme: "light" }));
    });
    await gotoAppShell(page);

    const row = page.getByTestId(`sidebar-workspace-row-${getServerId()}:${workspace.workspaceId}`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();

    await expect(row).toHaveAttribute("aria-selected", "true");
    await expect(row).toHaveCSS("background-color", "rgb(212, 212, 216)");
    await page.screenshot({
      path: testInfo.outputPath("light-selected-workspace.png"),
      fullPage: true,
    });
  } finally {
    await workspace.cleanup();
  }
});

test("keeps the selected workspace visible after retiring Pure black", async ({
  page,
}, testInfo) => {
  const workspace = await seedWorkspace({
    repoPrefix: "pure-black-selected-workspace-",
    title: "Selected workspace",
  });

  try {
    await page.addInitScript(() => {
      localStorage.setItem("@otto:app-settings", JSON.stringify({ theme: "pureBlack" }));
    });
    await gotoAppShell(page);

    const row = page.getByTestId(`sidebar-workspace-row-${getServerId()}:${workspace.workspaceId}`);
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();

    await expect(row).toHaveAttribute("aria-selected", "true");
    await expect(row).toHaveCSS("background-color", "rgb(28, 28, 28)");
    await page.screenshot({
      path: testInfo.outputPath("pure-black-selected-workspace.png"),
      fullPage: true,
    });
  } finally {
    await workspace.cleanup();
  }
});

test("applies the interface font size to settings text", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("@otto:app-settings", JSON.stringify({ uiBaseFontSize: 21 }));
  });
  await page.goto("/settings");
  await expect(page.getByTestId("settings-sidebar")).toBeVisible();
  await openSettingsSection(page, "appearance");

  const sectionTitle = page.getByText("Theme", { exact: true }).first();
  await expect(sectionTitle).toHaveCSS("font-size", "18px");

  const interfaceSizeInput = page.getByLabel("Interface font size");
  const contentSizeInput = page.getByLabel("Content font size");
  await expect(interfaceSizeInput).toHaveValue("21");
  await expect(contentSizeInput).toHaveValue("21");
  await interfaceSizeInput.fill("12");
  await interfaceSizeInput.press("Tab");

  await expect(interfaceSizeInput).toHaveValue("12");
  await expect(contentSizeInput).toHaveValue("21");
  await expect(sectionTitle).toHaveCSS("font-size", "10px");
});
