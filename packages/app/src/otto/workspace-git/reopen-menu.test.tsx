/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import Settings from "lucide-react-native/icons/settings";
import { ContextMenu, ContextMenuItem } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { openWorkspaceLifecyclePicker } from "./lifecycle-picker";

vi.mock("./lifecycle-picker", () => ({ openWorkspaceLifecyclePicker: vi.fn() }));
vi.mock("@/runtime/host-features", () => ({
  useHostFeature: (host: string, feature: string) =>
    host === "fixture" && feature === "ottoWorkspaceLifecycle",
}));
vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({ children }: { children: React.ReactNode }) => children,
}));
// The unit suite normally replaces every Lucide glyph with null.
vi.mock("lucide-react-native", async (original) => ({
  ...(await original<typeof import("lucide-react-native")>()),
  GitBranch: ({ size, color }: { size: number; color: string }) => (
    <svg width={size} stroke={color} />
  ),
}));

// The shared leading icon is created when the module loads.
vi.stubGlobal("React", React);
const { ReopenWorktreeMenuItem } = await import("./reopen-menu");
afterAll(() => vi.unstubAllGlobals());
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const target = { serverId: "fixture", projectId: "demo" };
const unsupported = { ...target, serverId: "unsupported" };
const settingsIcon = <Settings size={14} />;

test.each(["context", "dropdown"] as const)(
  "Reopen worktree uses the same leading slot and focus target as other %s actions",
  (surface) => {
    const Menu = surface === "context" ? ContextMenu : DropdownMenu;
    const Item = surface === "context" ? ContextMenuItem : DropdownMenuItem;
    render(
      <Menu defaultOpen>
        <Item leading={settingsIcon}>Open project settings</Item>
        <ReopenWorktreeMenuItem surface={surface} settingsTarget={target} testID="reopen" />
      </Menu>,
    );
    const settings = screen.getByRole("menuitem", { name: "Open project settings" });
    const row = screen.getByRole("menuitem", { name: "Reopen worktree…" });
    const slot = row.firstElementChild!;
    expect(getComputedStyle(slot).width).toBe(getComputedStyle(settings.firstElementChild!).width);
    expect(getComputedStyle(slot).width).toBe("16px");
    const icon = slot.querySelector("svg");
    expect(icon?.getAttribute("width")).toBe("14");
    expect(icon?.getAttribute("stroke")).toBe("#666666"); // Test theme's foregroundMuted.
    expect(row.tabIndex).toBe(-1);
    expect(row.querySelector("[tabindex],button")).toBeNull();
    act(() => row.focus());
    expect(document.activeElement).toBe(row);
    expect(openWorkspaceLifecyclePicker).not.toHaveBeenCalled();
    fireEvent.keyDown(row, { key: "Enter" });
    fireEvent.keyUp(row, { key: "Enter" });
    expect(openWorkspaceLifecyclePicker).toHaveBeenCalledExactlyOnceWith({
      kind: "reopen",
      ...target,
    });
  },
);

test("a host without workspace lifecycle support has no Reopen action", () => {
  render(
    <ContextMenu defaultOpen>
      <ReopenWorktreeMenuItem surface="context" settingsTarget={unsupported} testID="reopen" />
    </ContextMenu>,
  );
  expect(screen.queryByRole("menuitem")).toBeNull();
  expect(openWorkspaceLifecyclePicker).not.toHaveBeenCalled();
});
