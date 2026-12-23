import { readFile, writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { Page, Locator } from "@playwright/test";
import {
  mutateKnowledge,
  readKnowledgePage,
  readKnowledgeCatalog,
  readKnowledgeRoot,
  readKnowledgeLinkHealth,
  inspectKnowledgeFormat,
  readKnowledgeHostDefaults,
  saveKnowledgeHostDefaults,
  type KnowledgeScope,
} from "@getpaseo/plugin/otto/project-knowledge";
import { test, expect } from "../support/fixtures";
import { seedWorkspace } from "../support/helpers/seed-client";
import { connectDaemonClient } from "../support/helpers/daemon-client-loader";
import { gotoAppShell } from "../support/helpers/app";
import { openWorkspaceContextMenu } from "../support/helpers/sidebar";
import { getServerId } from "../support/helpers/server-id";
import {
  callKnowledgeMcp,
  openKnowledgeMaintenance,
  openWorkspaceKnowledge,
} from "../support/helpers/otto-knowledge";
test.use({ e2eDaemonConfig: { pluginsEnabled: true } });

async function proveHostDefaults(input: {
  page: Page;
  client: Pick<DaemonClient, "invokePluginRpc">;
  scope: KnowledgeScope;
  compact: boolean;
}) {
  const { page, client, scope, compact } = input;
  const read = async () => {
    const result = readKnowledgeHostDefaults.output.parse(
      await client.invokePluginRpc("otto-project-knowledge", readKnowledgeHostDefaults.name, {
        hostId: scope.hostId,
      }),
    );
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
  };
  const origin = await read();
  const originalLabel = origin.defaultStoreLocation === "repository" ? "Repository" : "Host";
  const nextLabel = originalLabel === "Repository" ? "Host" : "Repository";
  try {
    if (compact) {
      await page.getByRole("button", { name: "Open menu", exact: true }).first().click();
    }
    // Settings remembers its last section. Follow the real control without
    // requiring an unrelated General landing route before choosing Workspaces.
    const settingsButton = page.locator('[data-testid="sidebar-settings"]:visible').first();
    await expect(settingsButton).toBeVisible();
    await settingsButton.click();
    await page.getByTestId("settings-host-section-workspaces").click();
    await page.getByTestId("settings-feature-knowledge").getByRole("button").click();
    const form = page.getByTestId("knowledge-host-defaults");
    // Host defaults must be usable without guessing or first selecting a project.
    await expect(form).toBeVisible();
    await form
      .getByRole("button", { name: `New store location: ${originalLabel}`, exact: true })
      .click();
    await page.getByRole("menuitem", { name: nextLabel, exact: true }).click();
    await expect(form.getByRole("button", { name: "Save default", exact: true })).toHaveCount(0);
    await expect
      .poll(async () => (await read()).defaultStoreLocation)
      .toBe(nextLabel === "Host" ? "host" : "repository");
    const catalog = readKnowledgeCatalog.output.parse(
      await client.invokePluginRpc("otto-project-knowledge", readKnowledgeCatalog.name, {
        scope,
        includeInactive: true,
        query: "",
        offset: 0,
        limit: 50,
      }),
    );
    expect(catalog).toMatchObject({ ok: true, value: { settings: { location: "host" } } });
    await form
      .getByRole("button", { name: `New store location: ${nextLabel}`, exact: true })
      .click();
    await page.getByRole("menuitem", { name: originalLabel, exact: true }).click();
    await expect
      .poll(async () => (await read()).defaultStoreLocation)
      .toBe(origin.defaultStoreLocation);
  } finally {
    const current = await read();
    if (current.defaultStoreLocation !== origin.defaultStoreLocation) {
      const restored = saveKnowledgeHostDefaults.output.parse(
        await client.invokePluginRpc("otto-project-knowledge", saveKnowledgeHostDefaults.name, {
          hostId: scope.hostId,
          expectedRevision: current.revision,
          defaultStoreLocation: origin.defaultStoreLocation,
        }),
      );
      expect(restored.ok).toBe(true);
    }
  }
}

async function proveConfirmedPurge(
  page: Page,
  surface: Locator,
  client: Pick<DaemonClient, "invokePluginRpc">,
  scope: KnowledgeScope,
  id: string,
) {
  const result = mutateKnowledge.output.parse(
    await client.invokePluginRpc("otto-project-knowledge", mutateKnowledge.name, {
      scope,
      command: {
        action: "create",
        kind: "finding",
        id,
        title: "Accidental fixture",
        statement: "This selected fixture will be purged.",
        tags: [],
      },
    }),
  );
  expect(result.ok).toBe(true);
  await surface
    .getByTestId(`knowledge-record-${id}`)
    .getByRole("button", { name: "Open Accidental fixture", exact: true })
    .click();
  await surface.getByRole("button", { name: "More entry actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Permanently delete", exact: true }).click();
  const editor = surface.getByTestId("knowledge-editor");
  await editor
    .getByRole("textbox", { name: "Reason", exact: true })
    .fill("Human confirmed removing this accidental fixture.");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await editor.getByRole("button", { name: "Delete permanently", exact: true }).click();
  await expect(editor.getByRole("textbox", { name: "Reason", exact: true })).toHaveValue(
    "Human confirmed removing this accidental fixture.",
  );
  page.once("dialog", (dialog) => void dialog.accept());
  await editor.getByRole("button", { name: "Delete permanently", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(surface.getByRole("button", { name: "Back to pages", exact: true })).toHaveCount(0);
  const removed = readKnowledgePage.output.parse(
    await client.invokePluginRpc("otto-project-knowledge", readKnowledgePage.name, {
      scope,
      kind: "finding",
      id,
    }),
  );
  expect(removed).toMatchObject({ ok: false, error: { code: "not_found" } });
}

async function proveLinkHealth(
  surface: Locator,
  client: Pick<DaemonClient, "invokePluginRpc">,
  scope: KnowledgeScope,
  workspaceId: string,
) {
  const root = readKnowledgeRoot.output.parse(
    await client.invokePluginRpc("otto-project-knowledge", readKnowledgeRoot.name, {
      scope,
      slug: "background",
    }),
  );
  if (!root.ok || !root.value) throw new Error("Initialized fixture root is unavailable");
  const changed = mutateKnowledge.output.parse(
    await client.invokePluginRpc("otto-project-knowledge", mutateKnowledge.name, {
      scope,
      command: {
        action: "root",
        slug: "background",
        expectedRevision: root.value.revision,
        body: "# Background\n\nLink-health source fixture.\n\n[[missing-link-proof|Unresolved fixture]]",
      },
    }),
  );
  expect(changed.ok).toBe(true);
  const health = surface.getByTestId("knowledge-link-health");
  await health.getByRole("button", { name: "Check links", exact: true }).click();
  await expect(
    health.getByText("Missing or inactive target: [[missing-link-proof]]", { exact: true }),
  ).toBeVisible();
  const mcp = readKnowledgeLinkHealth.output.parse(
    await callKnowledgeMcp("lint_project_knowledge_links", { workspaceId, limit: 50 }),
  );
  expect(mcp).toMatchObject({
    ok: true,
    value: {
      issues: [{ source: { type: "root", slug: "background" }, target: "missing-link-proof" }],
    },
  });
  await health.getByRole("button", { name: "Open source", exact: true }).click();
  await expect(surface.getByRole("button", { name: "Edit root", exact: true })).toBeVisible();
  await expect(surface.getByText("Link-health source fixture.", { exact: true })).toBeVisible();
}

async function proveFormatConversion(
  page: Page,
  surface: Locator,
  client: Pick<DaemonClient, "invokePluginRpc">,
  scope: KnowledgeScope,
  project: { workspaceId: string; repoPath: string },
  id: string,
) {
  const catalog = readKnowledgeCatalog.output.parse(
    await client.invokePluginRpc("otto-project-knowledge", readKnowledgeCatalog.name, {
      scope,
      includeInactive: true,
      query: "",
      offset: 0,
      limit: 50,
    }),
  );
  if (!catalog.ok) throw new Error(catalog.error.message);
  const oldId = `${id}-old-format`;
  const jsonId = `${id}-json-format`;
  const oldFile = path.join(catalog.value.settings.path, "knowledge/requirements", `${oldId}.md`);
  const oldRaw = `---\nid: ${oldId}\nkind: requirement\ntitle: Older Markdown fixture\nstatus: confirmed\ntags: []\ncreated_at: "2026-01-01T00:00:00.000Z"\nupdated_at: "2026-01-01T00:00:00.000Z"\nfuture: { retained: true }\n---\n# Older Markdown fixture\n\n## Current truth\n\nRetained older truth.\n\n## Evidence\n\nRetained older evidence.\n\n## Timeline\n\n- 2026-01-01T00:00:00.000Z [decision] Original record\n`;
  const jsonFile = path.join(project.repoPath, ".otto/project-knowledge.json");
  const jsonRaw = JSON.stringify({
    version: 1,
    records: [
      {
        id: jsonId,
        kind: "requirement",
        title: "Older JSON fixture",
        statement: "Retained JSON truth.",
        tags: [],
        status: "confirmed",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  });
  await writeFile(oldFile, oldRaw);
  await writeFile(jsonFile, jsonRaw);
  const form = surface.getByTestId("knowledge-format");
  await form.getByRole("button", { name: "Inspect formats", exact: true }).click();
  await expect(form.getByText("2 records need conversion", { exact: true })).toBeVisible();
  const inspected = inspectKnowledgeFormat.output.parse(
    await callKnowledgeMcp("inspect_project_knowledge_format", {
      workspaceId: project.workspaceId,
    }),
  );
  if (!inspected.ok) throw new Error(inspected.error.message);
  await expect(
    form.getByText(`Recovery: ${inspected.value.recoveryPath}`, { exact: true }),
  ).toBeVisible();
  await form
    .getByRole("textbox", { name: "Conversion reason", exact: true })
    .fill("Human reviewed conversion fixture");
  page.once("dialog", (dialog) => void dialog.dismiss());
  await form.getByRole("button", { name: "Convert formats", exact: true }).click();
  expect(await readFile(oldFile, "utf8")).toBe(oldRaw);
  page.once("dialog", (dialog) => void dialog.accept());
  await form.getByRole("button", { name: "Convert formats", exact: true }).click();
  await expect(
    form.getByText(`2 records converted. Recovery bytes: ${inspected.value.recoveryPath}`, {
      exact: true,
    }),
  ).toBeVisible();
  expect(await readFile(jsonFile, "utf8")).toBe(jsonRaw);
  expect(
    await readFile(
      path.join(inspected.value.recoveryPath, "store/knowledge/requirements", `${oldId}.md`),
      "utf8",
    ),
  ).toBe(oldRaw);
  const imported = readKnowledgePage.output.parse(
    await callKnowledgeMcp("read_project_knowledge", {
      workspaceId: project.workspaceId,
      id: jsonId,
    }),
  );
  expect(imported).toMatchObject({
    ok: true,
    value: { statement: "Retained JSON truth.", status: "confirmed" },
  });
  const converted = readKnowledgePage.output.parse(
    await callKnowledgeMcp("read_project_knowledge", {
      workspaceId: project.workspaceId,
      id: oldId,
    }),
  );
  expect(converted).toMatchObject({
    ok: true,
    value: {
      statement: "Retained older truth.",
      status: "confirmed",
      timeline: expect.stringContaining("Retained older evidence."),
    },
  });
  const health = surface.getByTestId("knowledge-link-health");
  await health.getByRole("button", { name: "Check links", exact: true }).click();
  await expect(
    health.getByText("Missing or inactive target: [[missing-link-proof]]", { exact: true }),
  ).toBeVisible();
  await expect(
    health.getByText("The owning host could not complete this Knowledge operation.", {
      exact: false,
    }),
  ).toHaveCount(0);
}

for (const compact of [false, true]) {
  test(`Knowledge search keeps focus across catalog requests (${compact ? "compact" : "wide"})`, async ({
    page,
  }) => {
    if (compact) await page.setViewportSize({ width: 390, height: 844 });
    const project = await seedWorkspace({ repoPrefix: "otto-knowledge-search-", git: false });
    try {
      for (const id of ["apple", "zinc", "zebra"]) {
        const created = await callKnowledgeMcp("manage_project_knowledge", {
          workspaceId: project.workspaceId,
          command: {
            action: "create",
            kind: "finding",
            id,
            title: id,
            statement: "Search fixture",
            tags: [],
          },
        });
        expect(created).toMatchObject({ ok: true });
      }
      const surface = await openWorkspaceKnowledge({
        page,
        workspaceId: project.workspaceId,
        compact,
      });
      const search = surface.getByRole("textbox", { name: "Search titles and tags" });
      const apple = surface.getByTestId("knowledge-record-apple");
      const zinc = surface.getByTestId("knowledge-record-zinc");
      const zebra = surface.getByTestId("knowledge-record-zebra");
      await expect(apple).toBeVisible();
      await search.click();
      // Send keys to the focused node. Locator actions would refocus a replacement input.
      await page.keyboard.type("z");
      await expect(apple).toHaveCount(0);
      await expect(zinc).toBeVisible();
      await expect(search).toBeFocused();
      await page.keyboard.type("ebra");
      await expect(search).toHaveValue("zebra");
      await expect(zinc).toHaveCount(0);
      await expect(zebra).toBeVisible();
      await expect(search).toBeFocused();
      await page.keyboard.type("x");
      await expect(surface.getByText("No matching Knowledge pages.")).toBeVisible();
      await expect(search).toBeFocused();
      await page.keyboard.press("Backspace");
      await expect(zebra).toBeVisible();
      await expect(search).toHaveValue("zebra");
      await expect(search).toBeFocused();
      await surface.getByRole("button", { name: "Clear", exact: true }).click();
      await expect(search).toHaveValue("");
      await expect(apple).toBeVisible();
    } finally {
      await project.cleanup();
    }
  });

  test(`Knowledge workspace menu, editing, MCP-shared revisions and explicit storage (${compact ? "compact" : "wide"})`, async ({
    page,
    e2eWorker,
  }, testInfo) => {
    void e2eWorker;
    if (compact) await page.setViewportSize({ width: 390, height: 844 });
    const project = await seedWorkspace({
      repoPrefix: "otto-knowledge-",
      title: "Knowledge fixture",
      git: false,
    });
    const client = await connectDaemonClient<
      Pick<DaemonClient, "connect" | "close" | "invokePluginRpc">
    >({ clientIdPrefix: "knowledge-ui-proof" });
    const scope = {
      hostId: getServerId(),
      target: { kind: "workspace" as const, id: project.workspaceId },
    };
    const id = compact ? "compact-proof" : "wide-proof";
    try {
      await gotoAppShell(page);
      if (compact) {
        await page.getByRole("button", { name: "Open menu", exact: true }).first().click();
        await page
          .getByTestId(`sidebar-workspace-kebab-${getServerId()}:${project.workspaceId}`)
          .click();
      } else await openWorkspaceContextMenu(page, project.workspaceId);
      await page.getByText("Open Knowledge", { exact: true }).click();
      const surface = page.getByTestId("otto-knowledge-page").filter({ visible: true });
      await expect(surface).toBeVisible();
      await openKnowledgeMaintenance(surface);
      await surface.getByRole("button", { name: "Initialize roots", exact: true }).click();
      await surface.getByRole("button", { name: "New entry", exact: true }).click();
      const editor = surface.getByTestId("knowledge-editor");
      await editor.getByRole("textbox", { name: "Page ID", exact: true }).fill(id);
      await editor.getByRole("textbox", { name: "Title", exact: true }).fill("Knowledge proof");
      await editor
        .getByRole("textbox", { name: "Markdown", exact: true })
        .fill("Original source-backed draft.");
      const bodyBox = await editor
        .getByRole("textbox", { name: "Markdown", exact: true })
        .boundingBox();
      expect(bodyBox!.height).toBeGreaterThanOrEqual(180);
      const box = await editor.boundingBox();
      expect(box!.width).toBeLessThanOrEqual(720);
      expect(box!.x).toBeGreaterThanOrEqual(16);
      await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeInViewport();
      await editor.getByRole("button", { name: "Save", exact: true }).click();
      await surface
        .getByTestId(`knowledge-record-${id}`)
        .getByRole("button", { name: "Open Knowledge proof", exact: true })
        .click();
      await expect(
        surface.getByText("Original source-backed draft.", { exact: true }),
      ).toBeVisible();
      await expect(surface.getByTestId("knowledge-document-toolbar")).toBeInViewport();
      await expect(surface.getByTestId("knowledge-document-footer")).toHaveText(`${id}.md`);
      await expect(surface.getByTestId("knowledge-document-footer")).toBeInViewport();
      const catalog = readKnowledgeCatalog.output.parse(
        await callKnowledgeMcp("list_project_knowledge", {
          workspaceId: project.workspaceId,
          includeInactive: true,
          limit: 50,
        }),
      );
      expect(catalog).toMatchObject({ ok: true, value: { records: [{ id }] } });
      const mcpPage = readKnowledgePage.output.parse(
        await callKnowledgeMcp("read_project_knowledge", {
          workspaceId: project.workspaceId,
          includeInactive: true,
          id,
        }),
      );
      expect(mcpPage).toMatchObject({
        ok: true,
        value: { statement: "Original source-backed draft." },
      });
      const sourcePath = path.join(project.repoPath, ".otto/knowledge/requirements", `${id}.md`);
      const beforeExternal = await readFile(sourcePath, "utf8");
      await writeFile(
        sourcePath,
        beforeExternal.replace("Original source-backed draft.", "External editor conclusion."),
      );
      await expect(surface.getByText("External editor conclusion.", { exact: true })).toBeVisible();
      await surface.getByRole("button", { name: "Edit truth", exact: true }).click();
      const markdown = editor.getByRole("textbox", { name: "Markdown", exact: true });
      await markdown.fill("Local draft survives a peer write.");
      await editor
        .getByRole("textbox", { name: "Reason", exact: true })
        .fill("Review local change");
      const current = readKnowledgePage.output.parse(
        await client.invokePluginRpc("otto-project-knowledge", readKnowledgePage.name, {
          scope,
          kind: "requirement",
          id,
        }),
      );
      if (!current.ok) throw new Error(current.error.message);
      const peer = mutateKnowledge.output.parse(
        await client.invokePluginRpc("otto-project-knowledge", mutateKnowledge.name, {
          scope,
          command: {
            action: "truth",
            kind: "requirement",
            id,
            expectedRevision: current.value.revision,
            statement: "Peer conclusion.",
            reason: "Verified peer change",
          },
        }),
      );
      expect(peer.ok).toBe(true);
      await editor.getByRole("button", { name: "Save", exact: true }).click();
      await expect(markdown).toHaveValue("Local draft survives a peer write.");
      await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
      await expect(
        editor.getByText("Knowledge changed. Your draft is retained; reload before saving.", {
          exact: true,
        }),
      ).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("knowledge-draft-conflict.png") });
      page.once("dialog", (dialog) => void dialog.dismiss());
      await editor.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(markdown).toHaveValue("Local draft survives a peer write.");
      page.once("dialog", (dialog) => void dialog.accept());
      await editor.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(surface.getByText("Peer conclusion.", { exact: true })).toBeVisible();
      const original = await readFile(sourcePath);
      if (compact)
        await surface.getByRole("button", { name: "Back to pages", exact: true }).click();
      await openKnowledgeMaintenance(surface);
      await surface.getByRole("button", { name: "Change storage", exact: true }).click();
      await surface
        .getByRole("button", { name: "Store location: Repository", exact: true })
        .click();
      await page.getByRole("menuitem", { name: "Host", exact: true }).click();
      await expect(
        surface.getByRole("button", { name: "Store location: Host", exact: true }),
      ).toBeVisible();
      const confirmMigration = async () => {
        const dialog = await page.waitForEvent("dialog");
        const message = dialog.message();
        await dialog.accept();
        expect(message).toContain("copy and verify the existing store");
      };
      await Promise.all([
        confirmMigration(),
        surface.getByRole("button", { name: "Copy and switch", exact: true }).click(),
      ]);
      await expect
        .poll(async () => {
          const result = readKnowledgeCatalog.output.parse(
            await client.invokePluginRpc("otto-project-knowledge", readKnowledgeCatalog.name, {
              scope,
              includeInactive: true,
              query: "",
              offset: 0,
              limit: 50,
            }),
          );
          return result.ok ? result.value.settings.location : "unavailable";
        })
        .toBe("host");
      expect(await readFile(sourcePath)).toEqual(original);
      await page.screenshot({ path: testInfo.outputPath("knowledge-host-settings.png") });
      if (compact)
        await surface.getByRole("button", { name: "Back to pages", exact: true }).click();
      await proveConfirmedPurge(page, surface, client, scope, `${id}-purge`);
      await surface
        .getByTestId(`knowledge-record-${id}`)
        .getByRole("button", { name: "Open Knowledge proof", exact: true })
        .click();
      const hosted = readKnowledgeCatalog.output.parse(
        await client.invokePluginRpc("otto-project-knowledge", readKnowledgeCatalog.name, {
          scope,
          includeInactive: true,
          query: "",
          offset: 0,
          limit: 50,
        }),
      );
      if (!hosted.ok) throw new Error(hosted.error.message);
      await unlink(path.join(hosted.value.settings.path, "knowledge/requirements", `${id}.md`));
      await expect(surface.getByTestId(`knowledge-record-${id}`)).toHaveCount(0);
      await expect(surface.getByRole("button", { name: "Edit truth", exact: true })).toHaveCount(0);
      await expect(surface.getByRole("button", { name: "Back to pages", exact: true })).toHaveCount(
        0,
      );
      await expect(surface.getByRole("button", { name: "New entry", exact: true })).toBeVisible();
      expect(await readFile(sourcePath)).toEqual(original);
      await openKnowledgeMaintenance(surface);
      await proveLinkHealth(surface, client, scope, project.workspaceId);
      if (compact)
        await surface.getByRole("button", { name: "Back to pages", exact: true }).click();
      await openKnowledgeMaintenance(surface);
      await proveFormatConversion(page, surface, client, scope, project, id);
      await page.screenshot({ path: testInfo.outputPath("knowledge-format-conversion.png") });
      await proveHostDefaults({ page, client, scope, compact });
      await page.screenshot({ path: testInfo.outputPath("knowledge-host-defaults.png") });
    } catch (error) {
      await page.screenshot({ path: testInfo.outputPath("knowledge-before-cleanup.png") });
      throw error;
    } finally {
      try {
        await client.close();
      } finally {
        await project.cleanup();
      }
    }
  });
}
