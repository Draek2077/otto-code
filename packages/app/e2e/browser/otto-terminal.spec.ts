// OTTO(chat): exercise the same visible activity indicators as the shipped app.
import { test, expect } from "../support/fixtures";
import { gotoAppShell, openSettings } from "../support/helpers/app";
import { getServerId } from "../support/helpers/server-id";
import { seedWorkspace } from "../support/helpers/seed-client";
import { connectDaemonClient } from "../support/helpers/daemon-client-loader";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { readTerminalSettings, saveTerminalSettings } from "@getpaseo/plugin/otto/terminal";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { prepareTerminalPath } from "../../src/terminal/drop/terminal-path";
import { buildTerminalWorkspaceUrl, getTerminalBufferText } from "../support/helpers/terminal-perf";

async function terminalFontLoaded(page: Page) {
  return page.evaluate(() =>
    Array.from(document.fonts).some(
      (face) => face.family.replace(/^"|"$/g, "") === "OttoNerdSymbols" && face.status === "loaded",
    ),
  );
}

async function clickTerminalDirectory(page: Page, testInfo: TestInfo, directory: string) {
  const point = await page.evaluate((pathText) => {
    const terminal = window.__paseoTerminal;
    const screen = terminal?.element?.querySelector(".xterm-screen");
    if (!terminal || !screen) throw new Error("Terminal renderer is unavailable");
    const rect = screen.getBoundingClientRect();
    const buffer = terminal.buffer.active;
    for (let row = buffer.viewportY; row < buffer.viewportY + terminal.rows; row++) {
      const line = buffer.getLine(row);
      if (!line || line.isWrapped) continue;
      let text = line.translateToString(true);
      for (let next = row + 1; buffer.getLine(next)?.isWrapped; next++) {
        text += buffer.getLine(next)!.translateToString(true);
      }
      if (text === pathText)
        return {
          x: rect.left + (1.5 * rect.width) / terminal.cols,
          y: rect.top + ((row - buffer.viewportY + 0.5) * rect.height) / terminal.rows,
          text,
          row,
          col: 1,
          rows: terminal.rows,
          cols: terminal.cols,
          viewportY: buffer.viewportY,
          screen: rect.toJSON(),
        };
    }
    throw new Error("Folder link was not visible in the terminal");
  }, directory);
  await page.mouse.move(point.x, point.y);
  await writeFile(
    testInfo.outputPath("terminal-link-position.json"),
    JSON.stringify(point, null, 2),
  );
  try {
    await expect(
      page.getByTestId("terminal-surface").filter({ visible: true }).locator(".xterm-screen"),
    ).toHaveClass(/xterm-cursor-pointer/);
  } catch (error) {
    await page.screenshot({ path: testInfo.outputPath("terminal-link-hover.png") });
    throw error;
  }
  await page.mouse.click(point.x, point.y);
}

test.use({ e2eDaemonConfig: { pluginsEnabled: true } });
for (const compact of [false, true]) {
  test(`Terminal settings, pinned saves, diagnostics and bundled symbols (${compact ? "compact" : "wide"})`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120000);
    if (compact) await page.setViewportSize({ width: 390, height: 844 });
    const workspace = await seedWorkspace({ repoPrefix: "otto-terminal-", git: false });
    const client = await connectDaemonClient<
      Pick<
        DaemonClient,
        | "connect"
        | "close"
        | "invokePluginRpc"
        | "createTerminal"
        | "listTerminals"
        | "killTerminal"
        | "captureTerminal"
      >
    >({ clientIdPrefix: "terminal-acceptance" });
    const hostId = getServerId();
    const read = async () =>
      readTerminalSettings.output.parse(
        await client.invokePluginRpc("otto-terminal", readTerminalSettings.name, { hostId }),
      );
    try {
      let current = await read();
      await client.invokePluginRpc("otto-terminal", saveTerminalSettings.name, {
        hostId,
        expectedRevision: current.revision,
        patch: { terminalTitleMode: "auto", terminalTitleIncludePaths: false },
      });
      await gotoAppShell(page);
      if (compact) {
        await page.getByRole("button", { name: "Open menu", exact: true }).first().click();
        await page.locator('[data-testid="sidebar-settings"]:visible').first().click();
      } else await openSettings(page);
      await page.getByTestId("settings-host-section-terminals").click();
      const automatic = page.getByRole("switch", { name: "Automatic titles", exact: true });
      await expect(automatic).toBeChecked();
      await automatic.click();
      await expect.poll(async () => (await read()).preferences.terminalTitleMode).toBe("default");
      await expect(automatic).toBeEnabled();
      current = await read();
      await client.invokePluginRpc("otto-terminal", saveTerminalSettings.name, {
        hostId,
        expectedRevision: current.revision,
        patch: { terminalTitleIncludePaths: true },
      });
      await automatic.click();
      await expect(page.getByRole("alert")).toContainText(
        "Terminal settings changed. Reload before saving.",
      );
      await expect(automatic).toBeChecked();
      await expect(page.getByRole("button", { name: "Save preferences", exact: true })).toHaveCount(
        0,
      );
      page.once("dialog", (dialog) => void dialog.dismiss());
      await page.getByRole("button", { name: "Reload settings", exact: true }).click();
      await expect(automatic).toBeChecked();
      page.once("dialog", (dialog) => void dialog.accept());
      await page.getByRole("button", { name: "Reload settings", exact: true }).click();
      await expect(automatic).not.toBeChecked();
      await page.getByRole("button", { name: "Test compatibility", exact: true }).click();
      await expect(page.getByTestId("terminal-check-resize")).toContainText("PASS", {
        timeout: 30000,
      });
      await expect(page.getByTestId("terminal-check-alternate-screen")).toContainText("PASS");
      await page.screenshot({ path: testInfo.outputPath("terminal-settings.png") });
      const droppedPath = "/tmp/a$(printf WRONG) '& #.txt";
      const quoted = prepareTerminalPath(droppedPath);
      const drop = await client.createTerminal(workspace.repoPath, "Literal filename", undefined, {
        workspaceId: workspace.workspaceId,
        command: "/bin/sh",
        args: ["-c", `printf '%s\\n' ${quoted}; sleep 15`],
      });
      if (!drop.terminal) throw new Error(drop.error ?? "No filename probe terminal");
      const dropId = drop.terminal.id;
      await expect
        .poll(async () => (await client.captureTerminal(dropId, { stripAnsi: true })).lines)
        .toContain(droppedPath);
      // The compact shell retains inactive terminals. Retire the disposable
      // drop fixture before reading the next terminal through the xterm probe.
      await client.killTerminal(dropId);
      const directory = path.join(workspace.repoPath, "src/config.d");
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, "guide.md"), "# Terminal folder destination\n");
      const launched = await client.createTerminal(
        workspace.repoPath,
        "Stable terminal",
        undefined,
        {
          workspaceId: workspace.workspaceId,
          command: process.execPath,
          args: [
            "-e",
            `process.stdout.write("\\x1b]0;/some/project/ignored-title\\x07\\uf120 Terminal symbols \\ue0b0\\r\\n" + ${JSON.stringify(directory)} + "\\r\\n"); setInterval(()=>{},1000)`,
          ],
        },
      );
      if (!launched.terminal) throw new Error(launched.error ?? "No terminal was created");
      const terminalId = launched.terminal.id;
      await page.goto(buildTerminalWorkspaceUrl(workspace.workspaceId, terminalId));
      await expect(
        page.getByTestId("terminal-surface").filter({ visible: true }).first(),
      ).toBeVisible();
      await expect.poll(() => terminalFontLoaded(page)).toBe(true);
      // Compact terminal routes intentionally omit the desktop tab strip.
      if (!compact)
        await expect(
          page
            .getByTestId(`workspace-tab-terminal_${terminalId}`)
            .filter({ visible: true })
            .first(),
        ).toContainText("Stable terminal");
      expect(
        (await client.listTerminals(workspace.repoPath)).terminals.find(
          (terminal) => terminal.id === terminalId,
        )?.name,
      ).toBe("Stable terminal");
      await page.screenshot({ path: testInfo.outputPath("terminal-symbols.png") });
      await expect
        .poll(() => getTerminalBufferText(page, { joinWrappedLines: true }))
        .toContain(directory);
      await clickTerminalDirectory(page, testInfo, directory);
      await expect(
        page.getByTestId("file-explorer-tree-scroll").getByText("guide.md", { exact: true }),
      ).toBeVisible();
      await expect(page.getByText("Requested path is not a file", { exact: true })).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath("terminal-directory.png") });
    } finally {
      await client.close();
      await workspace.cleanup();
    }
  });
}
