import { useCallback, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { useAppSettings } from "@/hooks/use-settings";
import { getOverlayRoot } from "@/lib/overlay-root";
import { visualizerPlacement } from "./preferences";

const slotStyle = { display: "contents" } as const;

function SidebarLayer({ children, transient }: { children: ReactElement; transient: boolean }) {
  const { settings } = useAppSettings();
  const elevated = transient && visualizerPlacement(settings) === "pip";
  // Keep one portal target so docking and resizing preserve the workspace list and its scroll.
  // Only a transient sidebar above an active PIP leaves the normal shell layout.
  const [host] = useState(() => document.createElement("div"));
  const attach = useCallback(
    (slot: HTMLDivElement | null) => {
      if (!slot) {
        host.remove();
        return;
      }
      // The PIP is layer 1, menus start at 10, and dialogs start at 20.
      host.style.cssText = elevated
        ? "position:fixed;inset:0;pointer-events:none;z-index:2"
        : "display:contents";
      (elevated ? getOverlayRoot() : slot).appendChild(host);
    },
    [elevated, host],
  );
  return (
    <div ref={attach} style={slotStyle}>
      {createPortal(children, host)}
    </div>
  );
}

export function visualizerSidebarLayer(children: ReactElement, transient: boolean) {
  if (typeof document === "undefined") return children;
  return <SidebarLayer transient={transient}>{children}</SidebarLayer>;
}
