import { expect, test, vi } from "vitest";
import { ottoScreenContext } from "./screen-context";

const plugin = { id: "otto-kanban", serverId: "a" };
const input = { screenId: "board" };

test("active and last hints resolve only through the selected host's actual workspace", () => {
  const lookupWorkspace = vi.fn(() => ({ id: "active", projectId: "project" }));
  expect(
    ottoScreenContext(plugin, input, {
      active: { serverId: "a", workspaceId: "active" },
      last: null,
      lookupWorkspace,
    }),
  ).toEqual({ screenId: "board", params: { projectHostId: "a", projectId: "project" } });
  expect(lookupWorkspace).toHaveBeenCalledWith("a", "active");
  lookupWorkspace.mockClear();
  expect(
    ottoScreenContext(plugin, input, {
      active: { serverId: "b", workspaceId: "other" },
      last: { serverId: "a", workspaceId: "remembered" },
      lookupWorkspace,
    }),
  ).toEqual({ screenId: "board", params: { projectHostId: "a", projectId: "project" } });
  expect(lookupWorkspace).toHaveBeenCalledExactlyOnceWith("a", "remembered");
});

test("missing, removed, or other-host context never chooses the first available project", () => {
  const lookupWorkspace = vi.fn(() => null);
  expect(
    ottoScreenContext(plugin, input, {
      active: { serverId: "b", workspaceId: "other" },
      last: null,
      lookupWorkspace,
    }),
  ).toBe(input);
  expect(lookupWorkspace).not.toHaveBeenCalled();
  expect(
    ottoScreenContext(plugin, input, {
      active: { serverId: "a", workspaceId: "removed" },
      last: null,
      lookupWorkspace,
    }),
  ).toBe(input);
});

test("explicit project choices and unrelated plugins bypass hint resolution", () => {
  const context = {
    active: null,
    last: null,
    lookupWorkspace: vi.fn(() => ({ id: "wrong", projectId: "wrong" })),
  };
  const explicit = { screenId: "board", params: { projectHostId: "b", projectId: "explicit" } };
  expect(ottoScreenContext(plugin, explicit, context)).toBe(explicit);
  expect(ottoScreenContext({ ...plugin, id: "other" }, input, context)).toBe(input);
  expect(context.lookupWorkspace).not.toHaveBeenCalled();
});

test("a workspace command resolves its bound workspace without falling back to another choice", () => {
  const lookupWorkspace = vi.fn(() => ({ id: "command", projectId: "command-project" }));
  const command = { screenId: "board", params: { workspaceId: "command" } };
  const context = {
    active: null,
    last: { serverId: "a", workspaceId: "last" },
    lookupWorkspace,
  };
  expect(ottoScreenContext(plugin, command, context)).toEqual({
    screenId: "board",
    params: {
      workspaceId: "command",
      projectHostId: "a",
      projectId: "command-project",
    },
  });
  expect(lookupWorkspace).toHaveBeenCalledExactlyOnceWith("a", "command");
});

test("a standalone active workspace does not borrow the last project's board", () => {
  const lookupWorkspace = vi.fn((_host: string, id: string) => ({
    id,
    projectId: id === "last" ? "wrong" : null,
  }));
  expect(
    ottoScreenContext(plugin, input, {
      active: { serverId: "a", workspaceId: "standalone" },
      last: { serverId: "a", workspaceId: "last" },
      lookupWorkspace,
    }),
  ).toBe(input);
  expect(lookupWorkspace).toHaveBeenCalledExactlyOnceWith("a", "standalone");
});

test("Context uses the exact workspace even when it has no project", () => {
  const context = {
    active: { serverId: "a", workspaceId: "standalone" },
    last: null,
    lookupWorkspace: () => ({ id: "standalone", projectId: null }),
  };
  expect(
    ottoScreenContext(
      { ...plugin, id: "otto-project-knowledge" },
      { screenId: "context-management" },
      context,
    ),
  ).toEqual({
    screenId: "context-management",
    params: { projectHostId: "a", workspaceId: "standalone" },
  });
});

test("artifact links and settings never inherit an unrelated workspace", () => {
  const context = {
    active: { serverId: "a", workspaceId: "a1" },
    last: null,
    lookupWorkspace: vi.fn(() => null),
  };
  const link = { screenId: "artifacts", params: { artifactRef: "destination" } };
  expect(ottoScreenContext({ ...plugin, id: "otto-artifacts" }, link, context)).toBe(link);
  const settings = { screenId: "project-settings" };
  expect(ottoScreenContext(plugin, settings, context)).toBe(settings);
  expect(context.lookupWorkspace).not.toHaveBeenCalled();
});
