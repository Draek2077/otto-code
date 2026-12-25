import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, test } from "../support/fixtures";
import { getServerId } from "../support/helpers/server-id";
import { seedWorkspace } from "../support/helpers/seed-client";
import { buildHostWorkspaceRoute } from "../../src/utils/host-routes";
import { buildWorkspaceTabPersistenceKey } from "../../src/workspace-tabs/model";

test.use({ e2eDaemonConfig: { pluginsEnabled: true } });

for (const saved of [true, false]) {
  test(`a phone can open a desktop tab on the host ${saved ? "with its address" : "without a saved URL"}`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const workspace = await seedWorkspace({ repoPrefix: "otto-browser-handoff-" });
    let visits = 0;
    const server = createServer((req, response) => {
      if (req.url === "/fixture") visits++;
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end("<title>Host fixture</title><h1>Workspace browser</h1>");
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const socket = server.address();
      if (!socket || typeof socket === "string") throw new Error("Expected a local HTTP port");
      const url = `http://127.0.0.1:${socket.port}/fixture`;
      const serverId = getServerId();
      const workspaceKey = buildWorkspaceTabPersistenceKey({
        serverId,
        workspaceId: workspace.workspaceId,
      });
      if (!workspaceKey) throw new Error("Missing workspace key");
      const browserId = randomUUID();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(
        (seed) => {
          if (window.top !== window) return;
          const tabId = `browser_${seed.browserId}`;
          const tab = {
            tabId,
            target: { kind: "browser", browserId: seed.browserId },
            createdAt: 1,
          };
          const pane = { id: "main", tabIds: [tabId], tabs: [tab], focusedTabId: tabId };
          const layout = { root: { kind: "pane", pane }, focusedPaneId: pane.id };
          localStorage.setItem(
            "workspace-layout-state",
            JSON.stringify({
              state: { layoutByWorkspace: { [seed.workspaceKey]: layout } },
              version: 0,
            }),
          );
          if (seed.saved) {
            const record = {
              browserId: seed.browserId,
              url: seed.url,
              title: "Desktop tab",
              createdAt: 1,
              isLoading: false,
              canGoBack: false,
              canGoForward: false,
              faviconUrl: null,
              lastError: null,
            };
            localStorage.setItem(
              "workspace-browser-store",
              JSON.stringify({
                state: { browsersById: { [seed.browserId]: record } },
                version: 0,
              }),
            );
          }
        },
        { workspaceKey, browserId, url, saved },
      );
      await page.goto(buildHostWorkspaceRoute(serverId, workspace.workspaceId));
      const open = page.getByRole("button", {
        name: saved ? "Open in Host Browser" : "New browser on host",
        exact: true,
      });
      await expect(open).toBeVisible();
      expect(visits).toBe(0);
      await page.screenshot({ path: testInfo.outputPath("browser-choice.png") });
      await open.click();
      const hosted = page.getByTestId("otto-host-browser").filter({ visible: true });
      await expect(hosted.getByRole("img", { name: "Host browser page", exact: true })).toBeVisible(
        { timeout: 65_000 },
      );
      const address = hosted.getByLabel("Browser address", { exact: true });
      if (!saved) {
        await address.fill(url);
        await address.press("Enter");
      }
      await expect.poll(() => visits).toBeGreaterThan(0);
      await expect(address).toHaveValue(url);
      await page.screenshot({ path: testInfo.outputPath("browser-hosted.png") });
    } finally {
      server.close();
      server.closeAllConnections();
      await workspace.cleanup();
    }
  });
}
