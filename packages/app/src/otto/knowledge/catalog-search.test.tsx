/** @vitest-environment jsdom */
import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { createTestPluginTab, subscribeToTestPlugin } from "@/otto/plugin-test-fixture";
import { PluginRpcProvider } from "@getpaseo/plugin/client/host";
import {
  readKnowledgeCatalog,
  type KnowledgeCatalog,
} from "@getpaseo/plugin/otto/project-knowledge";
import { lightTheme } from "@/styles/theme";
import * as layout from "@/constants/layout";

vi.mock("@getpaseo/plugin/client", async (original) => {
  const installation = {};
  return {
    ...(await original<typeof import("@getpaseo/plugin/client")>()),
    usePaseo: () => installation,
  };
});
vi.mock("./use-knowledge-changes", () => ({ useKnowledgeChanges: () => null }));
vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/components/ui/switch", () => ({ Switch: () => null }));
vi.mock("@/components/ui/dropdown-menu", () => ({}));
vi.mock("@/components/ui/dropdown-trigger", () => ({}));
vi.mock("@/components/ui/tooltip", async () => {
  const { Pressable } = await import("react-native");
  return {
    Tooltip: ({ children }: { children: React.ReactNode }) => children,
    TooltipTrigger: Pressable,
    TooltipContent: () => null,
  };
});
vi.mock("@/components/resize-handle", () => ({ ResizeHandle: () => null }));
vi.mock("../ui/feature-browser", () => ({
  featureBrowserStyles: {},
  FeatureEmptyState: () => null,
}));

let ProjectKnowledgeWorkspace: typeof import("./plugin-ui").ProjectKnowledgeWorkspace;
beforeAll(async () => {
  vi.stubGlobal("React", React);
  ({ ProjectKnowledgeWorkspace } = await import("./plugin-ui"));
}, 60_000);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
afterAll(() => {
  vi.unstubAllGlobals();
});

function catalog(id: string): KnowledgeCatalog {
  return {
    settings: {
      projectId: "project",
      label: "Project",
      revision: "0".repeat(64),
      location: "repository",
      override: null,
      directoryName: null,
      path: "/fixture",
    },
    records: [
      {
        id,
        title: id,
        kind: "finding",
        status: "confirmed",
        tags: [],
        updatedAt: "2026-01-01T00:00:00Z",
        revision: "1".repeat(64),
      },
    ],
    total: 1,
    nextOffset: null,
    roots: [],
  };
}

function catalogRequests() {
  const reads = new Map<string, ReturnType<typeof Promise.withResolvers<KnowledgeCatalog>>>();
  const invoke = async (method: string, input: unknown) => {
    expect(method).toBe(readKnowledgeCatalog.name);
    const { query, scope } = readKnowledgeCatalog.input.parse(input);
    const read = Promise.withResolvers<KnowledgeCatalog>();
    reads.set(JSON.stringify([scope.target.id, query]), read);
    return { ok: true, value: await read.promise };
  };
  async function request(query: string, id = "first") {
    const key = JSON.stringify([id, query]);
    await waitFor(() => expect(reads.has(key)).toBe(true));
    return reads.get(key)!;
  }
  return { invoke, request };
}

const host = { id: "host", label: "Host" };
const wideLayout = { compact: false, platform: "web" } as const;
const compactLayout = { compact: true, platform: "web" } as const;
function fixture(compact = false) {
  vi.spyOn(layout, "useIsCompactFormFactor").mockReturnValue(compact);
  const panel = createTestPluginTab();
  const cache = new QueryClient();
  const { invoke, request } = catalogRequests();
  const workspace = (id: string) => (
    <QueryClientProvider client={cache}>
      <PluginRpcProvider invoke={invoke} subscribe={subscribeToTestPlugin}>
        <ProjectKnowledgeWorkspace
          context="workspace"
          {...panel}
          workspaceId={id}
          host={host}
          theme={lightTheme}
          layout={compact ? compactLayout : wideLayout}
        />
      </PluginRpcProvider>
    </QueryClientProvider>
  );
  const view = render(workspace("first"));
  return { request, cache, switchWorkspace: () => view.rerender(workspace("second")) };
}

it.each([false, true])(
  "keeps focus across overlapping searches and ignores late results (compact: %s)",
  async (compact) => {
    const { request, cache } = fixture(compact);
    expect(screen.queryByRole("textbox")).toBeNull();
    (await request("")).resolve(catalog("apple"));
    const search = await screen.findByRole<HTMLInputElement>("textbox", {
      name: "Search titles and tags",
    });
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Previous" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    search.focus();
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: "z" } });
    const first = await request("z");
    expect(document.activeElement).toBe(search);
    expect(screen.queryByText("Loading Knowledge...")).toBeNull();
    fireEvent.change(search, { target: { value: "ze" } });
    (await request("ze")).resolve(catalog("zebra"));
    await screen.findByRole("button", { name: "Open zebra" });
    first.resolve(catalog("zinc"));
    await waitFor(() => expect(cache.isFetching()).toBe(0));
    expect(screen.queryByTestId("knowledge-record-zinc")).toBeNull();
    expect(search.value).toBe("ze");
    expect(document.activeElement).toBe(search);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await screen.findByTestId("knowledge-record-apple");
    expect(search.value).toBe("");
  },
);

it("starts a new workspace with an initial load and an empty search", async () => {
  const { request, cache, switchWorkspace } = fixture();
  (await request("")).resolve(catalog("apple"));
  const search = await screen.findByRole("textbox", { name: "Search titles and tags" });
  fireEvent.change(search, { target: { value: "z" } });
  const previous = await request("z");
  switchWorkspace();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByTestId("knowledge-record-apple")).toBeNull();
  (await request("", "second")).resolve(catalog("orange"));
  await screen.findByTestId("knowledge-record-orange");
  previous.resolve(catalog("zinc"));
  await waitFor(() => expect(cache.isFetching()).toBe(0));
  expect(screen.queryByTestId("knowledge-record-zinc")).toBeNull();
  expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("");
});
