// OTTO(storage): browser fixtures seed the physical Otto storage keys.
import { randomUUID } from "node:crypto";
import { expect, metroTest as test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { buildCreateAgentPreferences, buildSeededHost } from "../support/helpers/daemon-registry";
import { startIsolatedHostDaemon } from "../support/helpers/isolated-host-daemon";
import { seedWorkspace } from "../support/helpers/seed-client";

test("Sessions shows an empty placeholder when the host has no history", async ({ page }) => {
  const serverId = `srv_sessions_empty_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const daemon = await startIsolatedHostDaemon(serverId, { pluginFixturePage: page });
  let workspace: Awaited<ReturnType<typeof seedWorkspace>> | null = null;

  try {
    workspace = await seedWorkspace({
      repoPrefix: "sessions-empty-",
      port: daemon.port,
    });
    const host = buildSeededHost({
      serverId,
      endpoint: `127.0.0.1:${daemon.port}`,
      nowIso: new Date().toISOString(),
    });
    await page.route(/:(?:6767|6768|6868|6788)\b/, (route) => route.abort());
    await page.routeWebSocket(/:(?:6767|6768|6868|6788)\b/, async (webSocket) => {
      await webSocket.close({ code: 1008, reason: "Blocked developer daemon during e2e." });
    });
    await page.addInitScript(
      ({ seededHost, preferences }) => {
        localStorage.setItem("@otto:e2e", "1");
        localStorage.setItem("@otto:daemon-registry", JSON.stringify([seededHost]));
        localStorage.setItem("@otto:create-agent-preferences", JSON.stringify(preferences));
      },
      { seededHost: host, preferences: buildCreateAgentPreferences() },
    );

    await gotoAppShell(page);
    await page.getByTestId("sidebar-history").click();
    await expect(page).toHaveURL(/\/sessions(?:[/?#]|$)/);
    await expect(page.getByTestId("sessions-empty")).toContainText("No sessions yet");
    await expect(page.locator('[data-testid^="agent-row-"]')).toHaveCount(0);
  } finally {
    await workspace?.cleanup();
    await daemon.close();
  }
});
