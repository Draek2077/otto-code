import RawStorage from "@react-native-async-storage/async-storage";
import { beforeEach, expect, it } from "vitest";
import {
  collectAllTabs,
  createWorkspaceLayoutStore,
  findPaneById,
} from "@/stores/workspace-layout-store";
import { workspaceTabTargetsEqual } from "@/workspace-tabs/identity";
import { chatProfileLabels, restoreDraftChatProfile } from "@/otto/chat/identity/profile-binding";
import { createOttoStorageContinuity, OTTO_APP_RECOVERY_PREFIX } from "@/otto/storage-continuity";

const name = "workspace-layout-state";
const workspaceKey = "paired:project";
const otherKey = "local:other";
const legacySetup = {
  provider: "codex",
  cwd: "/project",
  modeId: null,
  model: "gpt-5",
  thinkingOptionId: "high",
  featureValues: { webSearch: true, sandbox: "workspace-write" },
};

function pane(id: string, targets: Record<string, unknown>[]) {
  const tabs = targets.map((target, index) => ({
    target,
    tabId: id + "-" + index,
    createdAt: index + 1,
  }));
  return {
    kind: "pane",
    pane: {
      id,
      tabs,
      tabIds: tabs.map((tab) => tab.tabId),
      focusedTabId: tabs[0].tabId,
      tabOrientation: "vertical",
    },
  };
}

beforeEach(async () => {
  await RawStorage.clear();
});

it("restores mixed 0.9.35 layouts without losing other workspaces, chat, draft, or terminal tabs", async () => {
  const original = JSON.stringify({
    version: 3,
    state: {
      explorerSidebarPaneIdByWorkspace: { [workspaceKey]: "explorer" },
      layoutByWorkspace: {
        [workspaceKey]: {
          focusedPaneId: "main",
          root: {
            kind: "group",
            group: {
              id: "split",
              direction: "horizontal",
              sizes: [0.5, 0.3, 0.2],
              children: [
                pane("main", [
                  { kind: "terminal", terminalId: "shell" },
                  { kind: "agent", agentId: "chat" },
                  { kind: "draft", draftId: "draft", setup: legacySetup },
                  { kind: "browser", browserId: "web" },
                  { kind: "fileHistory", path: "notes.md", startLine: 4, endLine: 9 },
                ]),
                pane("tools", [
                  { kind: "projectKnowledge", selection: { kind: "root", slug: "architecture" } },
                  { kind: "contextManagement" },
                  { kind: "artifact", artifactId: "report" },
                  { kind: "visualizer" },
                  { kind: "architecturalView", viewId: "map" },
                  { kind: "architecturalViewDraft", viewId: "draft-view", draftId: "author" },
                  { kind: "workflowRun", runId: "run" },
                  { kind: "orchestrationGraph", graphId: "plan" },
                  {
                    kind: "codeRename",
                    path: "source.ts",
                    line: 2,
                    column: 3,
                    symbol: "a",
                    newName: "b",
                  },
                  { kind: "codeReferences", path: "other.ts", line: 7, column: 4, symbol: "a" },
                  { kind: "refine", paths: ["notes.md"] },
                  { kind: "gitLog", operation: "log" },
                  { kind: "project_search" },
                  { kind: "communicationsRoom", providerId: "zoom", conversationId: "archived" },
                ]),
                pane("explorer", [{ kind: "files" }, { kind: "changes_tree" }]),
              ],
            },
          },
        },
        [otherKey]: {
          focusedPaneId: "other",
          root: pane("other", [{ kind: "agent", agentId: "unrelated" }]),
        },
      },
    },
  });
  await RawStorage.setItem(name, original);
  const storage = createOttoStorageContinuity(RawStorage);
  for (let restart = 0; restart < 2; restart++) {
    const store = createWorkspaceLayoutStore(undefined, storage);
    await store.persist.rehydrate();
    const layouts = store.getState().layoutByWorkspace;
    expect(Object.keys(layouts).sort()).toEqual([otherKey, workspaceKey]);
    const { root } = layouts[workspaceKey];
    expect(findPaneById(root, "main")?.focusedTabId).toBe("main-0");
    expect(findPaneById(root, "main")?.tabOrientation).toBe("vertical");
    expect(findPaneById(root, "tools")?.tabOrientation).toBe("vertical");
    const targets = collectAllTabs(root).map((tab) => tab.target);
    expect(targets).toEqual(
      expect.arrayContaining([
        { kind: "terminal", terminalId: "shell" },
        { kind: "agent", agentId: "chat" },
        { kind: "browser", browserId: "web" },
        { kind: "file_history", path: "notes.md", range: { startLine: 4, endLine: 9 } },
        { kind: "draft", draftId: "author" },
        expect.objectContaining({
          kind: "draft",
          draftId: "draft",
          setup: expect.objectContaining({ providerOptions: legacySetup.featureValues }),
        }),
        {
          kind: "plugin",
          pluginId: "otto-project-knowledge",
          panelId: "knowledge",
          context: "workspace",
        },
        { kind: "plugin", pluginId: "otto-artifacts", panelId: "artifacts", context: "workspace" },
      ]),
    );
    expect(collectAllTabs(layouts[otherKey].root).map((tab) => tab.target)).toContainEqual({
      kind: "agent",
      agentId: "unrelated",
    });
  }
  expect(await RawStorage.getItem(OTTO_APP_RECOVERY_PREFIX + name)).toBe(original);
  const rewritten = JSON.parse((await RawStorage.getItem(name))!);
  expect(
    rewritten.state.layoutByWorkspace[workspaceKey].root.group.children[0].pane.tabOrientation,
  ).toBe("vertical");
});

it("keeps alignment local to a pane across splits, empty tabs and host changes", async () => {
  const storage = createOttoStorageContinuity(RawStorage);
  const store = createWorkspaceLayoutStore(undefined, storage);
  await store.persist.rehydrate();
  const state = store.getState();
  const localKey = "local:project";
  state.setPaneTabOrientation(workspaceKey, "main", "horizontal");
  state.setPaneTabOrientation(localKey, "main", "vertical");
  const moved = state.openTab({
    workspaceKey,
    target: { kind: "agent", agentId: "chat" },
    intent: "reveal",
  });
  const side = state.splitPane(workspaceKey, {
    targetPaneId: "main",
    tabId: moved!,
    position: "right",
  });
  expect(side).toBeTruthy();
  const split = store.getState().layoutByWorkspace[workspaceKey];
  expect(findPaneById(split.root, "main")?.tabOrientation).toBe("horizontal");
  expect(findPaneById(split.root, side)).not.toHaveProperty("tabOrientation");
  state.setPaneTabOrientation(workspaceKey, side!, "vertical");
  state.setPaneTabOrientation(workspaceKey, "main", "horizontal");
  state.setPaneTabOrientation(workspaceKey, "missing", "horizontal");
  expect(store.getState().layoutByWorkspace[workspaceKey].focusedPaneId).toBe(side);
  const restored = createWorkspaceLayoutStore(undefined, storage);
  await restored.persist.rehydrate();
  const layouts = restored.getState().layoutByWorkspace;
  const root = layouts[workspaceKey].root;
  expect(findPaneById(root, "main")?.tabOrientation).toBe("horizontal");
  expect(findPaneById(root, side)).toMatchObject({
    tabOrientation: "vertical",
    focusedTabId: moved,
  });
  expect(findPaneById(layouts[localKey].root, "main")?.tabOrientation).toBe("vertical");

  restored.getState().setPaneTabOrientation(workspaceKey, "main", null);
  const cleared = createWorkspaceLayoutStore(undefined, storage);
  await cleared.persist.rehydrate();
  const next = cleared.getState().layoutByWorkspace[workspaceKey].root;
  expect(findPaneById(next, "main")).not.toHaveProperty("tabOrientation");
  expect(findPaneById(next, side)?.tabOrientation).toBe("vertical");
});

it("ignores invalid legacy tab alignment without losing the chat", async () => {
  const root = pane("main", [{ kind: "agent", agentId: "retained" }]);
  root.pane.tabOrientation = "unsupported";
  await RawStorage.setItem(
    name,
    JSON.stringify({
      version: 3,
      state: { layoutByWorkspace: { [workspaceKey]: { root, focusedPaneId: "main" } } },
    }),
  );
  const store = createWorkspaceLayoutStore(undefined, createOttoStorageContinuity(RawStorage));
  await store.persist.rehydrate();
  const restored = store.getState().layoutByWorkspace[workspaceKey].root;
  expect(findPaneById(restored, "main")?.tabOrientation).toBeUndefined();
  expect(collectAllTabs(restored).map((tab) => tab.target)).toContainEqual({
    kind: "agent",
    agentId: "retained",
  });
});

it("persists a new draft profile and file history together and distinguishes changed profiles", async () => {
  const storage = createOttoStorageContinuity(RawStorage);
  const store = createWorkspaceLayoutStore(undefined, storage);
  await store.persist.rehydrate();
  const binding = { id: "agent-profile", name: "Reviewer", hostBinding: true };
  const { featureValues, ...rest } = legacySetup;
  const draft = {
    kind: "draft" as const,
    draftId: "resume",
    setup: { ...rest, labels: chatProfileLabels(binding), providerOptions: featureValues },
  };
  const history = {
    kind: "file_history" as const,
    path: "file.ts",
    range: { startLine: 1, endLine: 4 },
  };
  store.getState().openTab({ workspaceKey, target: draft, intent: "reveal" });
  store.getState().openTab({ workspaceKey, target: history, intent: "reveal" });
  const restored = createWorkspaceLayoutStore(undefined, storage);
  await restored.persist.rehydrate();
  const targets = collectAllTabs(restored.getState().layoutByWorkspace[workspaceKey].root).map(
    (tab) => tab.target,
  );
  expect(targets).toContainEqual(history);
  const resumed = targets.find((target) => target.kind === "draft");
  expect(restoreDraftChatProfile(resumed?.setup ?? null)).toEqual({ provider: "codex", binding });
  expect(workspaceTabTargetsEqual(draft, { ...draft, setup: { ...draft.setup, labels: {} } })).toBe(
    false,
  );
});
