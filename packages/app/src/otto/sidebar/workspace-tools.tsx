import type { ReactNode } from "react";

// Native panels retain their own compact workspace header.
export function WorkspaceToolsSlot() {
  return null;
}
export function WorkspaceTools({
  children,
}: {
  active: boolean;
  children: (compact: boolean) => ReactNode;
}) {
  return children(false);
}
