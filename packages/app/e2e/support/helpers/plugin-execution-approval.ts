import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { connectNewWorkspaceDaemonClient } from "./new-workspace";
import { pluginRequirements } from "./plugin-fixture";

export interface ClientProbePluginSpec {
  id: string;
  name: string;
  sidebarTitle: string;
  markerKey: string;
}

export async function createClientProbePlugin(spec: ClientProbePluginSpec): Promise<{
  directory: string;
  cleanup: () => Promise<void>;
}> {
  const directory = await mkdtemp(path.join(tmpdir(), `paseo-plugin-approval-${spec.id}-`));
  await writeFile(
    path.join(directory, "paseo-plugin.json"),
    JSON.stringify({
      id: spec.id,
      name: spec.name,
      requirements: pluginRequirements,
    }),
  );
  await writeFile(
    path.join(directory, "index.server.ts"),
    `export default function contribute() { return () => {}; }\n`,
  );
  await writeFile(
    path.join(directory, "index.client.tsx"),
    `import React from "react";
import { Text, View } from "react-native";
import { SidebarRow } from "@getpaseo/plugin/client/ui";

const executed = (globalThis.__paseoPluginExecutions = globalThis.__paseoPluginExecutions || []);
executed.push(${JSON.stringify(spec.markerKey)});

function ProbeScreen({ theme }) {
  return (
    <View style={{ flex: 1, padding: 24 }}>
      <Text style={{ color: theme.colors.foreground }}>${spec.name} screen</Text>
    </View>
  );
}

function ProbeItem({ currentScreen, openScreen }) {
  return (
    <SidebarRow
      icon="Puzzle"
      active={currentScreen?.screenId === "main"}
      onPress={() => openScreen({ screenId: "main" })}
    />
  );
}

export default function contribute(client) {
  client.addScreen({ id: "main", title: ${JSON.stringify(spec.sidebarTitle)}, Component: ProbeScreen });
  client.addSidebarHeaderItem({
    id: "main",
    title: ${JSON.stringify(spec.sidebarTitle)},
    Component: ProbeItem,
  });
  return () => {};
}
`,
  );
  return {
    directory,
    cleanup: () => rm(directory, { recursive: true, force: true }),
  };
}

export interface InstalledClientPluginsContext {
  install: (spec: ClientProbePluginSpec) => Promise<void>;
}

export async function withInstalledClientPlugins<T>(
  specs: readonly ClientProbePluginSpec[],
  run: (ctx: InstalledClientPluginsContext) => Promise<T>,
): Promise<T> {
  const client = await connectNewWorkspaceDaemonClient({ ownProjects: false });
  const previous = await client.getDaemonConfig();
  const created: Array<{ id: string; cleanup: () => Promise<void> }> = [];
  const install = async (spec: ClientProbePluginSpec) => {
    const fixture = await createClientProbePlugin(spec);
    created.push({ id: spec.id, cleanup: fixture.cleanup });
    await client.installDirectoryPlugin(fixture.directory);
  };
  try {
    await client.patchDaemonConfig({ pluginsEnabled: true });
    for (const spec of specs) {
      await install(spec);
    }
    return await run({ install });
  } finally {
    for (const item of created.toReversed()) {
      await client.removePlugin(item.id).catch(() => undefined);
    }
    await client
      .patchDaemonConfig({ pluginsEnabled: previous.config.pluginsEnabled ?? false })
      .catch(() => undefined);
    await client.close().catch(() => undefined);
    for (const item of created) {
      await item.cleanup().catch(() => undefined);
    }
  }
}

export function pluginExecutionBypassSwitch(page: Page): Locator {
  return page.getByRole("switch", { name: "Run extensions without asking", exact: true });
}

export function pluginExecutionBypassConfirmModal(page: Page): Locator {
  return page.getByTestId("plugin-execution-bypass-confirm-modal");
}

export async function expectPluginExecutionBypass(page: Page, enabled: boolean): Promise<void> {
  const toggle = pluginExecutionBypassSwitch(page);
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  await expect(toggle).toHaveAttribute("aria-checked", String(enabled));
}

export async function openPluginExecutionBypassConfirm(page: Page): Promise<void> {
  const toggle = pluginExecutionBypassSwitch(page);
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(pluginExecutionBypassConfirmModal(page)).toBeVisible();
}

export async function cancelPluginExecutionBypassConfirm(page: Page): Promise<void> {
  const modal = pluginExecutionBypassConfirmModal(page);
  await expect(modal).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expectPluginExecutionBypass(page, false);
}

export async function confirmPluginExecutionBypass(page: Page): Promise<void> {
  const modal = pluginExecutionBypassConfirmModal(page);
  await expect(modal).toBeVisible();
  await page.getByRole("button", { name: "Turn on", exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expectPluginExecutionBypass(page, true);
}

export async function setPluginExecutionBypass(page: Page, enabled: boolean): Promise<void> {
  if (enabled) {
    await openPluginExecutionBypassConfirm(page);
    await confirmPluginExecutionBypass(page);
    return;
  }
  const toggle = pluginExecutionBypassSwitch(page);
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(pluginExecutionBypassConfirmModal(page)).toHaveCount(0);
  await expectPluginExecutionBypass(page, false);
}

export function pluginApprovalSheet(page: Page): Locator {
  return page.getByTestId("plugin-execution-approval");
}

export async function expectPluginApprovalPrompt(
  page: Page,
  expected: { pluginId: string; progress?: string },
): Promise<void> {
  await expect(pluginApprovalSheet(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("plugin-execution-approval-plugin")).toContainText(
    expected.pluginId,
  );
  if (expected.progress) {
    await expect(page.getByTestId("plugin-execution-approval-progress")).toHaveText(
      expected.progress,
    );
  }
}

export async function allowPluginExecution(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Allow", exact: true }).click();
}

export async function declinePluginExecution(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Don't allow", exact: true }).click();
}

// OTTO(plugin-review): use stable plugin IDs, never names or substrings, to drive consent.
const TOGGLE_PREFIX = "plugin-execution-approval-toggle-";

export function reviewToggle(page: Page, pluginId: string) {
  return page.getByTestId(TOGGLE_PREFIX + pluginId);
}

async function reviewIds(page: Page): Promise<string[]> {
  const toggles = page.getByTestId("plugin-execution-approval-batch").getByRole("switch");
  return toggles.evaluateAll(
    (elements, prefix) =>
      elements.map((element) => {
        const id = element.getAttribute("data-testid");
        if (!id?.startsWith(prefix)) throw new Error("Approval row is missing its plugin ID");
        return id.slice(prefix.length);
      }),
    TOGGLE_PREFIX,
  );
}

export async function expectPluginReview(page: Page, expected: readonly string[]) {
  await expect(page.getByTestId("plugin-execution-approval-batch")).toBeVisible({
    timeout: 30_000,
  });
  await expect.poll(() => reviewIds(page)).toEqual(expected);
  for (const id of expected) {
    await expect(reviewToggle(page, id)).toHaveAttribute("aria-checked", "false");
  }
  await expect(page.getByTestId("plugin-execution-approval-allow-selected")).toBeDisabled();
}

export async function selectReviewPlugin(page: Page, pluginId: string) {
  const toggle = reviewToggle(page, pluginId);
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
}

interface ApprovalTarget {
  ids: string[];
  hostText: string;
  batch: boolean;
  key: string;
}

async function readPromptIdentity(page: Page): Promise<ApprovalTarget | null> {
  const host = page.getByTestId("plugin-execution-approval-host");
  if (!(await host.isVisible())) return null;
  const hostText = (await host.textContent())?.trim();
  if (!hostText) return null;
  const ids = await reviewIds(page);
  const batch = ids.length > 0;
  if (!batch) {
    const plugin = page.getByTestId("plugin-execution-approval-plugin");
    if (!(await plugin.isVisible())) return null;
    const identity = (await plugin.textContent())?.trim();
    if (!identity) return null;
    ids.push(identity.match(/\(([^()]+)\)$/)?.[1] ?? identity);
  }
  return { ids, batch, hostText, key: JSON.stringify([hostText, ids]) };
}

async function waitForNextApprovalTarget(
  page: Page,
  previousKey: string | null,
): Promise<ApprovalTarget> {
  let matched: ApprovalTarget | null = null;
  await expect
    .poll(
      async () => {
        const current = await readPromptIdentity(page);
        if (!current || current.key === previousKey) return false;
        matched = current;
        return true;
      },
      { timeout: 30_000, message: "Expected next plugin execution approval prompt" },
    )
    .toBe(true);
  if (!matched) throw new Error("Expected a plugin execution approval prompt");
  return matched;
}

/** Approve only the expected fixtures through the single prompt or same-host batch review. */
export async function approveClientPluginsInUi(
  page: Page,
  pluginIds: readonly string[],
): Promise<void> {
  const remaining = [...pluginIds];
  let previousKey: string | null = null;
  while (remaining.length > 0) {
    await expect(pluginApprovalSheet(page)).toBeVisible({ timeout: 30_000 });
    const target = await waitForNextApprovalTarget(page, previousKey);
    for (const id of target.ids) {
      const index = remaining.indexOf(id);
      if (index === -1) {
        throw new Error("Unexpected client plugin " + id + " on " + target.hostText);
      }
      remaining.splice(index, 1);
    }
    previousKey = target.key;
    if (target.batch) {
      await expectPluginReview(page, target.ids);
      for (const id of target.ids) await selectReviewPlugin(page, id);
      await page.getByTestId("plugin-execution-approval-allow-selected").click();
    } else {
      await allowPluginExecution(page);
    }
  }
  await expect(pluginApprovalSheet(page)).toHaveCount(0);
}

export async function getExecutedPluginMarkers(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const raw = (globalThis as { __paseoPluginExecutions?: unknown }).__paseoPluginExecutions;
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
  });
}

export async function expectExecutedPluginMarkers(
  page: Page,
  expected: readonly string[],
): Promise<void> {
  await expect.poll(() => getExecutedPluginMarkers(page)).toEqual(expected);
}

export async function expectExecutedPluginMarkersContain(
  page: Page,
  marker: string,
): Promise<void> {
  await expect.poll(() => getExecutedPluginMarkers(page)).toContain(marker);
}

export async function reloadKeepingPersistedState(page: Page): Promise<void> {
  await page.evaluate(() => {
    const nonce = localStorage.getItem("@otto:e2e-seed-nonce");
    if (!nonce) throw new Error("Expected e2e seed nonce before reload");
    localStorage.setItem("@otto:e2e-disable-default-seed-once", nonce);
  });
  await page.reload();
}
