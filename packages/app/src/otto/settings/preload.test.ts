/** @vitest-environment jsdom */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { settingsScreenLoader, useSettingsPreload } from "./preload";

const app = vi.hoisted(() => ({ visible: true }));
vi.mock("@/hooks/use-app-visible", () => ({ useAppVisible: () => app.visible }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("waits for startup, visibility and idle time, cancelling when hidden", () => {
  const idle = vi.fn((_callback: () => void) => 7);
  const cancel = vi.fn();
  vi.stubGlobal("requestIdleCallback", idle);
  vi.stubGlobal("cancelIdleCallback", cancel);
  const load = vi.spyOn(settingsScreenLoader, "load").mockResolvedValue(() => null);
  const screen = renderHook((ready) => useSettingsPreload(ready), { initialProps: false });
  expect(idle).not.toHaveBeenCalled();
  screen.rerender(true);
  expect(load).not.toHaveBeenCalled();
  app.visible = false;
  screen.rerender(true);
  expect(cancel).toHaveBeenCalledWith(7);
  expect(idle).toHaveBeenCalledTimes(1);
  app.visible = true;
  screen.rerender(true);
  idle.mock.calls[1][0]();
  expect(load).toHaveBeenCalledTimes(1);
});

it("cancels fallback timers on runtimes without idle callbacks", () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestIdleCallback", undefined);
  const load = vi.spyOn(settingsScreenLoader, "load").mockResolvedValue(() => null);
  const screen = renderHook(() => useSettingsPreload(true));
  screen.unmount();
  vi.advanceTimersByTime(2000);
  expect(load).not.toHaveBeenCalled();
});
