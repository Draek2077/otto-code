import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "../support/fixtures";
import { TerminalE2EHarness } from "../support/helpers/terminal-dsl";
import { getTerminalBufferText } from "../support/helpers/terminal-perf";
import { expectExplorerEntryVisible, expectFileTabOpen } from "../support/helpers/file-explorer";

async function printTerminalPaths(
  page: Page,
  harness: TerminalE2EHarness,
  paths: [string, ...string[]],
): Promise<void> {
  const terminal = await harness.createTerminal({
    name: path.basename(paths[0]),
    command: "bash",
    args: ["--noprofile", "--norc", "-c", 'printf "%s\\n" "$@"; exec cat', "bash", ...paths],
  });
  await harness.openTerminal(page, { terminalId: terminal.id });
  await expect
    .poll(() => getTerminalBufferText(page, { joinWrappedLines: true }), { timeout: 10_000 })
    .toContain(paths.join("\n"));
}

async function followPrintedTerminalPath(page: Page, lineIndex: number): Promise<void> {
  // Xterm links are canvas targets. Find the first cell of the requested logical line.
  const screen = page
    .getByTestId("terminal-surface")
    .filter({ visible: true })
    .locator(".xterm-screen");
  const { rows, row: targetRow } = await page.evaluate((index) => {
    const term = window.__paseoTerminal!;
    const buffer = term.buffer.active;
    let line = 0;
    for (let row = 0; row < term.rows; row++) {
      if (buffer.getLine(buffer.viewportY + row)?.isWrapped) continue;
      if (line++ === index) return { rows: term.rows, row };
    }
    throw new Error(`Terminal line ${index} is not visible`);
  }, lineIndex);
  const bounds = await screen.boundingBox();
  expect(bounds).not.toBeNull();
  const position = { x: 4, y: (bounds!.height / rows) * (targetRow + 0.5) };
  await screen.hover({ position });
  await expect(page.locator(".xterm-cursor-pointer").filter({ visible: true })).toBeVisible();
  await screen.click({
    position,
    modifiers: ["ControlOrMeta"],
  });
}

test("terminal links distinguish an outside folder from an outside file", async ({ page }) => {
  const harness = await TerminalE2EHarness.create({ tempPrefix: "terminal-links-" });
  const folder = await mkdtemp(path.join(tmpdir(), "terminal-folder-"));
  const file = path.join(folder, "note.txt");
  await writeFile(file, "Outside file contents");
  try {
    // OTTO(terminal): keep both paths on the same surface across the folder warning.
    await printTerminalPaths(page, harness, [folder, file]);
    await followPrintedTerminalPath(page, 0);
    await expect(
      page.getByText(`${folder} is outside this workspace`, { exact: true }),
    ).toBeVisible();

    await followPrintedTerminalPath(page, 1);
    await expectFileTabOpen(page, file);
    await expect(page.getByText("Outside file contents", { exact: true })).toBeVisible();
  } finally {
    await harness.cleanup();
    await rm(folder, { recursive: true, force: true });
  }
});

test("terminal links reveal workspace folders in Files", async ({ page }) => {
  const harness = await TerminalE2EHarness.create({ tempPrefix: "terminal-links-" });
  try {
    const folder = await mkdtemp(path.join(harness.tempRepo.path, "inside-"));
    await writeFile(path.join(folder, "nested-note.txt"), "Inside file contents");
    await printTerminalPaths(page, harness, [folder]);
    await followPrintedTerminalPath(page, 0);
    await expectExplorerEntryVisible(page, "nested-note.txt");
  } finally {
    await harness.cleanup();
  }
});
