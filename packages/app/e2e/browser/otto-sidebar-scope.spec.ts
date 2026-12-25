import { expect, test } from "../support/fixtures";
import { seedWorkspace } from "../support/helpers/seed-client";
import { getServerId } from "../support/helpers/server-id";
import { expectAppRoute } from "../support/helpers/route-assertions";
import { buildHostWorkspaceRoute } from "../../src/utils/host-routes";

test.use({ e2eDaemonConfig: { pluginsEnabled: true } });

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
