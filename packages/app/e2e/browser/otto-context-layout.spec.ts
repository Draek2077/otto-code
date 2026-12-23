import { writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Locator } from "@playwright/test";
import { test, expect, type Page } from "../support/fixtures";
import { seedWorkspace } from "../support/helpers/seed-client";
import { gotoAppShell } from "../support/helpers/app";
import { openWorkspaceContextMenu } from "../support/helpers/sidebar";
import { getServerId } from "../support/helpers/server-id";
import { buildPluginSurfaceRoute } from "../../src/plugins/routes";
test.use({ e2eDaemonConfig: { pluginsEnabled: true } });

async function drag(page: Page, handle: Locator, delta: { x: number; y: number }) {
  const bounds = await handle.getByRole("separator").boundingBox();
  if (!bounds) throw Error("Visible splitter geometry is unavailable");
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + delta.x, y + delta.y, { steps: 8 });
  await page.mouse.up();
}
const Preference = z.object({ version: z.literal(1), width: z.number(), summaryRatio: z.number() });
async function saved(page: Page) {
  return Preference.parse(
    await page.evaluate(() => JSON.parse(localStorage.getItem("otto-context-layout") ?? "null")),
  );
}
test("standalone Context keeps the warning and actions above the summary divider", async ({
  page,
}) => {
  const workspace = await seedWorkspace({
    repoPrefix: "otto-context-standalone-",
    title: "Reading controls fixture",
    git: false,
  });
  try {
    await writeFile(path.join(workspace.repoPath, "AGENTS.md"), "READING_CONTROLS_FIXTURE\n");
    await page.setViewportSize({ width: 1488, height: 962 });
    await gotoAppShell(page);
    // A short saved summary forces the split to account for the rendered controls.
    const preference = { version: 1, width: 320, summaryRatio: 0.2 };
    await page.evaluate(
      (value) => localStorage.setItem("otto-context-layout", JSON.stringify(value)),
      preference,
    );
    await page.goto(
      buildPluginSurfaceRoute(
        getServerId(),
        "otto-project-knowledge",
        { kind: "surface", id: "context-management" },
        { workspaceId: workspace.workspaceId },
      ),
    );
    const surface = page.getByTestId("otto-context-management-screen").filter({ visible: true });
    const hint = surface.getByText(/Dismissals last eight hours/);
    const divider = surface.getByTestId("context-summary-splitter");
    const sidebar = surface.getByTestId("context-reading-sidebar");
    await expect(surface.getByRole("button", { name: "Profile: Everyone" })).toBeVisible();
    await expect(divider).toBeVisible();
    await surface.getByRole("button", { name: "Inspection options" }).click();
    const available = await sidebar.evaluate((element) => element.parentElement!.clientWidth - 1);
    await expect
      .poll(async () => (await sidebar.boundingBox())?.width ?? 0)
      .toBe(Math.min(400, Math.round(available * 0.34)));
    await expect
      .poll(async () => {
        const warning = await hint.boundingBox();
        const action = await surface.getByRole("button", { name: "Refresh context" }).boundingBox();
        const handle = await divider.boundingBox();
        return (
          !!warning &&
          !!action &&
          !!handle &&
          Math.max(warning.y + warning.height, action.y + action.height) <= handle.y
        );
      })
      .toBe(true);
    await page.setViewportSize({ width: 1024, height: 662 });
    await expect(divider).toHaveCount(0);
    if (!(await hint.isVisible()))
      await surface.getByRole("button", { name: "Inspection options" }).click();
    await expect(hint).toBeInViewport({ ratio: 1 });
    await surface
      .getByRole("button", { name: /^Inspect source .*AGENTS\.md$/ })
      .first()
      .click();
    await expect(surface.getByRole("button", { name: "Compact with AI" })).toBeVisible();
    expect(await saved(page)).toEqual(preference);
  } finally {
    await workspace.cleanup();
  }
});
test("Context reading width and pane height persist; compact geometry does not reset them", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const workspace = await seedWorkspace({
    repoPrefix: "otto-context-layout-",
    title: "Reading layout fixture",
    git: false,
  });
  await writeFile(path.join(workspace.repoPath, "AGENTS.md"), "READING_LAYOUT_PROOF\n");
  try {
    await gotoAppShell(page);
    await openWorkspaceContextMenu(page, workspace.workspaceId);
    await page.getByText("Open Context", { exact: true }).click();
    const surface = page.getByTestId("otto-context-management").filter({ visible: true });
    const sidebar = surface.getByTestId("context-reading-sidebar");
    const summary = surface.getByTestId("context-reading-summary");
    await expect(sidebar).toBeVisible();
    const initialWidth = (await sidebar.boundingBox())!.width;
    const initialHeight = (await summary.boundingBox())!.height;
    await drag(page, surface.getByTestId("context-reading-splitter"), { x: 90, y: 0 });
    await expect
      .poll(async () => (await sidebar.boundingBox())!.width)
      .toBeGreaterThan(initialWidth + 40);
    await drag(page, surface.getByTestId("context-summary-splitter"), { x: 0, y: 60 });
    await expect
      .poll(async () => (await summary.boundingBox())!.height)
      .toBeGreaterThan(initialHeight + 30);
    await expect.poll(async () => (await saved(page)).summaryRatio).toBeGreaterThan(0.3);
    const preference = await saved(page);
    const width = (await sidebar.boundingBox())!.width;
    const height = (await summary.boundingBox())!.height;
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(surface.getByTestId("context-reading-splitter")).toHaveCount(0);
    await expect(surface.getByTestId("context-summary-splitter")).toHaveCount(0);
    expect(await saved(page)).toEqual(preference);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeCloseTo(width, 0);
    // Reload constructs a fresh app store and restores the persisted preference.
    await page.reload();
    await expect(sidebar).toBeVisible();
    await expect
      .poll(async () => (await sidebar.boundingBox())!.width)
      .toBeCloseTo(preference.width, 0);
    expect(await saved(page)).toEqual(preference);
    expect(height).toBeGreaterThan(initialHeight);
    await page.screenshot({
      path: testInfo.outputPath("context-reading-preferences.png"),
      fullPage: true,
    });
  } finally {
    await workspace.cleanup();
  }
});
