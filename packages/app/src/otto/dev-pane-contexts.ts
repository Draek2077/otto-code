import { createContext } from "react";
import { isDev, isWeb } from "@/constants/platform";
import type { PaneContextValue, PaneFocusContextValue } from "@/panels/pane-context";

function createPaneContexts() {
  return {
    PaneContext: createContext<PaneContextValue | null>(null),
    PaneFocusContext: createContext<PaneFocusContextValue | null>(null),
  };
}

declare global {
  var __ottoDevPaneContexts: ReturnType<typeof createPaneContexts> | undefined;
}

// A retained panel registration can outlive the module that renders its
// providers during development. Share only context identities within this
// renderer. Each provider still supplies its own pane and focus values.
export const { PaneContext, PaneFocusContext } =
  isDev && isWeb
    ? (globalThis.__ottoDevPaneContexts ??= createPaneContexts())
    : createPaneContexts();
