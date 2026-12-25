import type { ReactNode } from "react";

export function useSidebarPeek(_side: "left" | "right", _eligible: boolean) {
  return { visible: false, render: (children: ReactNode) => children };
}
