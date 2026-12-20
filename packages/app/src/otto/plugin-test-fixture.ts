import { vi } from "vitest";

/** A passive host for screens whose tests drive updates through the RPC fixture. */
export function subscribeToTestPlugin() {
  return Object.assign(vi.fn(), { ready: Promise.resolve(), release: async () => {} });
}

export function createTestPluginTab() {
  return {
    params: {},
    revision: 0,
    tab: {
      id: "fixture",
      state: undefined,
      setState: vi.fn(),
      setModified: vi.fn(),
      setTitle: vi.fn(),
    },
    openScreen: vi.fn(),
  };
}
