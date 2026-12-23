import type { Locator } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { test, expect, type Page } from "../support/fixtures";
import { connectSeedClient } from "../support/helpers/seed-client";
import { createTempGitRepo } from "../support/helpers/workspace";
import { getServerId } from "../support/helpers/server-id";
import { openChangesTreePanel } from "../support/helpers/workspace-tabs";
import { buildHostWorkspaceRoute } from "../../src/utils/host-routes";
import { readComparisonBase } from "../../../server/src/server/otto/workspace-git/comparison-base-store";

async function openChanges(page: Page) {
  // OTTO(comparison-base): both layouts use the Explorer's Changes tab.
  await openChangesTreePanel(page);
  const panel = page.getByTestId("changes-tree-panel").filter({ visible: true });
  await expect(panel.getByTestId("changes-header")).toBeVisible();
  return panel;
}
async function expectFiles(panel: Locator, compact: boolean, paths: string[]) {
  if (compact) {
    const headers = panel.locator("[data-diff-header-path]");
    await expect
      .poll(() =>
        headers.evaluateAll((items) =>
          items.map((item) => item.getAttribute("data-diff-header-path")),
        ),
      )
      .toEqual(paths);
  } else {
    await expect(
      panel.locator('[data-testid^="diff-tree-file-"][data-testid$="-name"]'),
    ).toHaveText(paths);
  }
}

for (const compact of [false, true]) {
  test(`parent branch changes the stacked diff and survives reload (${compact ? "compact" : "wide"})`, async ({
    page,
  }, info) => {
    test.setTimeout(240_000);
    await page.setViewportSize(
      compact ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    );
    const repo = await createTempGitRepo("comparison-picker-");
    const client = await connectSeedClient();
    let projectId: string | null = null;
    const git = (...args: string[]) =>
      execFileSync("git", args, {
        cwd: repo.path,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    try {
      git("checkout", "-b", "parent");
      await writeFile(path.join(repo.path, "parent.txt"), "parent work\n");
      git("add", ".");
      git("commit", "-m", "parent work");
      git("checkout", "-b", "child");
      await writeFile(path.join(repo.path, "child.txt"), "child work\n");
      git("add", ".");
      git("commit", "-m", "child work");
      git("branch", "disappearing-parent", "parent");
      git("update-ref", "refs/remotes/origin/parent", "main");
      const head = git("rev-parse", "HEAD");
      const created = await client.createWorkspace({
        source: { kind: "directory", path: repo.path },
      });
      if (!created.workspace)
        throw new Error(created.error ?? "The stacked workspace could not be opened");
      projectId = created.workspace.projectId;
      const route = buildHostWorkspaceRoute(getServerId(), created.workspace.id);
      await page.goto(route, { waitUntil: "commit" });
      const panel = await openChanges(page);
      await expect(panel.getByTestId("changes-branch-switcher")).toContainText("child");
      const mode = panel.getByTestId("changes-diff-status-trigger");
      await mode.click();
      await page.getByTestId("changes-diff-mode-committed").click();
      await expectFiles(panel, compact, ["child.txt", "parent.txt"]);
      const picker = panel.getByTestId("changes-diff-base");
      await picker.click();
      // The desktop combobox is a listbox. Compact presents the rows as sheet buttons.
      const branchOption = (name: string) =>
        page.getByRole(compact ? "button" : "option", { name, exact: true });
      await expect(branchOption("origin/parent")).toBeVisible();
      await page.screenshot({ path: info.outputPath("parent-branch-options.png") });
      await branchOption("origin/parent").click();
      await expect(picker).toContainText("vs origin/parent");
      await expectFiles(panel, compact, ["child.txt", "parent.txt"]);
      await picker.click();
      await branchOption("parent").click();
      await expect(picker).toContainText("vs parent");
      await expectFiles(panel, compact, ["child.txt"]);
      await page.screenshot({ path: info.outputPath("parent-branch-picker.png") });
      await page.reload({ waitUntil: "commit" });
      await openChanges(page);
      // OTTO(comparison-base): the checkout stores its parent, while a fresh
      // document starts in All changes. Verify that diff before switching views.
      await expect(mode).toContainText("All changes");
      await expectFiles(panel, compact, ["child.txt"]);
      expect(await readComparisonBase(repo.path, "child")).toBe("refs/heads/parent");
      await mode.click();
      await page.getByTestId("changes-diff-mode-committed").click();
      await expect(mode).toContainText("Committed");
      await expect(picker).toContainText("vs parent");
      await expectFiles(panel, compact, ["child.txt"]);
      await picker.click();
      await expect(branchOption("disappearing-parent")).toBeVisible();
      git("branch", "-D", "disappearing-parent");
      await branchOption("disappearing-parent").click();
      await expect(
        page.getByRole("alert").filter({ hasText: "That parent branch no longer exists" }),
      ).toBeVisible();
      await expect(picker).toContainText("vs parent");
      const repositoryDefault = branchOption("Repository default");
      await expect(repositoryDefault).toBeEnabled();
      await repositoryDefault.click();
      await expect.poll(() => readComparisonBase(repo.path, "child")).toBe("refs/heads/main");
      await expect(picker).toContainText("vs main");
      await expectFiles(panel, compact, ["child.txt", "parent.txt"]);
      expect(git("rev-parse", "HEAD")).toBe(head);
      expect(git("status", "--porcelain")).toBe("");
    } finally {
      await page.close();
      if (projectId) await client.removeProject(projectId);
      await client.close();
      await repo.cleanup();
    }
  });
}
