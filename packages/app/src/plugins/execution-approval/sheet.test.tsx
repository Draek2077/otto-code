/** @vitest-environment jsdom */
// OTTO(plugin-review): exercise consent through the sheet and the real queue.
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { i18n } from "@/i18n/i18next";
import { pluginExecutionApprovals as approvals } from "./index";
import { PluginExecutionApprovalSheet } from "./sheet";

void i18n;
const host = vi.hoisted(() => ({ connected: true }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} },
}));
vi.mock("@/runtime/host-runtime", () => ({
  getHostRuntimeStore: () => ({ getSnapshot: () => null, subscribe: () => () => {} }),
  useHosts: () => [{ serverId: "one", label: "Laptop" }],
  useHostRuntimeIsConnected: () => host.connected,
  useHostRuntimeStore: () => ({ getSnapshot: () => host.connected }),
  isHostRuntimeConnected: (snapshot: boolean) => snapshot,
}));
vi.mock("@/plugins/plugin-list", () => ({
  usePluginDisplayName: () => "Friendly",
  usePluginList: () => ({ data: [{ id: "otto-example", name: "Friendly" }] }),
}));
vi.mock("@/components/settings", () => ({
  SettingsCard: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SettingsRow: ({
    label,
    hint,
    children,
  }: {
    label: string;
    hint?: ReactNode;
    children?: ReactNode;
  }) => (
    <div>
      {label}
      {hint}
      {children}
    </div>
  ),
}));
vi.mock("@/components/adaptive-modal-sheet", () => ({
  AdaptiveModalSheet: ({
    visible,
    header,
    onClose,
    footer,
    children,
  }: {
    visible: boolean;
    header: { title: string };
    onClose: () => void;
    footer: ReactNode;
    children: ReactNode;
  }) =>
    visible ? (
      <div>
        <h1>{header.title}</h1>
        <button type="button" onClick={onClose}>
          Close
        </button>
        {children}
        {footer}
      </div>
    ) : null,
}));

beforeEach(async () => {
  vi.stubGlobal("React", React);
  host.connected = true;
  await approvals.load();
});
afterEach(() => {
  cleanup();
  approvals.clearHost("one");
  approvals.clearHost("two");
  vi.unstubAllGlobals();
});

function showReview() {
  approvals.reconcileHostPlugins("one", ["otto-example", "third-party"]);
  return render(<PluginExecutionApprovalSheet />);
}

it("starts unchecked and commits only individual choices for the displayed host", () => {
  showReview();
  const first = screen.getByRole("switch", { name: "otto-example" });
  expect(first.getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("switch", { name: "third-party" }).getAttribute("aria-checked")).toBe(
    "false",
  );
  expect(screen.getByTestId("plugin-execution-approval-host").textContent).toContain(
    "Laptop (one)",
  );
  expect(screen.getByText(/Unselected plugins/)).toBeTruthy();
  const allow = screen.getByTestId("plugin-execution-approval-allow-selected");
  fireEvent.click(allow);
  expect(approvals.getDecidedPluginIds("one")).toEqual([]);
  fireEvent.click(first);
  expect(first.getAttribute("aria-checked")).toBe("true");
  act(() => approvals.reconcileHostPlugins("two", ["otto-example"]));
  fireEvent.click(allow);
  expect(approvals.getDecision("one", "otto-example")).toBe("approved");
  expect(approvals.getDecision("one", "third-party")).toBe("declined");
  expect(approvals.getDecision("two", "otto-example")).toBeNull();
  expect(screen.queryByTestId("plugin-execution-approval-batch")).toBeNull();
  fireEvent.click(screen.getByTestId("plugin-execution-approval-decline"));
  expect(approvals.getDecision("two", "otto-example")).toBe("declined");
});

it("checks live connection at confirmation and forgets selections across disconnect", () => {
  const view = showReview();
  const first = screen.getByRole("switch", { name: "otto-example" });
  fireEvent.click(first);
  host.connected = false;
  fireEvent.click(screen.getByTestId("plugin-execution-approval-allow-selected"));
  expect(approvals.getDecidedPluginIds("one")).toEqual([]);
  view.rerender(<PluginExecutionApprovalSheet />);
  expect(screen.getByText("Plugin host is offline")).toBeTruthy();
  host.connected = true;
  view.rerender(<PluginExecutionApprovalSheet />);
  expect(first.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(screen.getByTestId("plugin-execution-approval-block-listed"));
  expect(approvals.getDecision("one", "otto-example")).toBe("declined");
  expect(approvals.getDecision("one", "third-party")).toBe("declined");
});

it("declines all pending prompts on close without committing toggled choices", () => {
  showReview();
  fireEvent.click(screen.getByRole("switch", { name: "otto-example" }));
  act(() => approvals.reconcileHostPlugins("two", ["other"]));
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(approvals.getDecision("one", "otto-example")).toBe("declined");
  expect(approvals.getDecision("two", "other")).toBe("declined");
  expect(approvals.getQueueState().pendingCount).toBe(0);
});
