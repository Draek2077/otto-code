import { expect, test } from "../support/fixtures";
import { seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import { expectAppRoute } from "../support/helpers/route-assertions";
import { buildHostWorkspaceRoute } from "../../src/utils/host-routes";

test.use({ e2eDaemonConfig: { pluginsEnabled: true } });

test("phone Extensions use two columns when they fit and keep workspaces within reach", async ({
  page,
}, testInfo) => {
  const workspace = await seedWorkspace({ repoPrefix: "otto-phone-extensions-" });
  try {
    const serverId = getServerId();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(buildHostWorkspaceRoute(serverId, workspace.workspaceId));
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    const group = page.getByTestId("sidebar-plugins").filter({ visible: true });
    const shortcuts = group.locator('[data-testid^="plugin-sidebar-otto-"]');
    const rows = () =>
      shortcuts.evaluateAll((buttons) =>
        buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
      );
    await expect(shortcuts).toHaveCount(6);
    await expect.poll(async () => new Set(await rows()).size).toBe(3);
    const row = page.getByTestId(`sidebar-workspace-row-${serverId}:${workspace.workspaceId}`);
    await expect(row).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("extensions-phone.png") });
    await page.setViewportSize({ width: 260, height: 844 });
    await expect.poll(async () => new Set(await rows()).size).toBe(6);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(async () => new Set(await rows()).size).toBe(3);
    await page.getByTestId("sidebar-plugins-header").click();
    await expect(group).toBeHidden();
    await page.getByTestId("sidebar-plugins-header").click();
    await group.getByTestId("plugin-sidebar-otto-project-knowledge-knowledge").click();
    await expect(
      page.getByRole("button", { name: `Project (${workspace.projectDisplayName})`, exact: true }),
    ).toBeVisible();
  } finally {
    await workspace.cleanup();
  }
});

test("Otto shortcuts start in the current workspace and allow a different project on the page", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const first = await seedWorkspace({ repoPrefix: "otto-scope-first-", title: "First workspace" });
  try {
    const second = await seedWorkspace({
      repoPrefix: "otto-scope-second-",
      title: "Second workspace",
    });
    try {
      const serverId = getServerId();
      const row = (id: string) => page.getByTestId(`sidebar-workspace-row-${serverId}:${id}`);
      const shortcut = (key: string) =>
        page.getByTestId(`plugin-sidebar-otto-${key}`).filter({ visible: true });
      const project = (name: string) =>
        page.getByRole("button", { name: `Project (${name})`, exact: true });
      const route = buildHostWorkspaceRoute(serverId, first.workspaceId);
      await page.goto(route);
      for (const key of [
        "project-knowledge-knowledge",
        "architectural-views-views",
        "kanban-kanban",
        "artifacts-artifacts",
        "workflows-workflows",
        "project-knowledge-context-management",
      ]) {
        await test.step(key, async () => {
          await shortcut(key).click();
          if (key === "project-knowledge-context-management") {
            await expect(
              page.getByRole("button", { name: `Workspace (${first.workspaceName})`, exact: true }),
            ).toBeVisible();
          } else {
            await expect(project(first.projectDisplayName)).toBeVisible();
          }
          if (key === "project-knowledge-knowledge") {
            await project(first.projectDisplayName).click();
            await page
              .getByRole("option", { name: second.projectDisplayName, exact: true })
              .click();
            await expect(project(second.projectDisplayName)).toBeVisible();
          }
          await row(first.workspaceId).click();
          await expectAppRoute(page, route);
        });
      }
      await shortcut("project-knowledge-knowledge").click();
      await expect(project(first.projectDisplayName)).toBeVisible();
      await row(second.workspaceId).click();
      await expectAppRoute(page, buildHostWorkspaceRoute(serverId, second.workspaceId));
      await shortcut("project-knowledge-knowledge").click();
      await expect(project(second.projectDisplayName)).toBeVisible();
      await shortcut("project-knowledge-context-management").click();
      await expect(
        page.getByRole("button", { name: `Workspace (${second.workspaceName})`, exact: true }),
      ).toBeVisible();
    } finally {
      await second.cleanup();
    }
  } finally {
    await first.cleanup();
  }
});
