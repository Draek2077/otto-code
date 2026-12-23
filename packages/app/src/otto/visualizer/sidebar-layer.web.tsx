import { useCallback, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { useFetchQuery } from "@/data/query";
import { loadAppSettingsFromStorage } from "@/hooks/use-settings";
import { APP_SETTINGS_QUERY_KEY, type AppSettings } from "@/hooks/use-settings/storage";
import { getOverlayRoot } from "@/lib/overlay-root";
import { visualizerPlacement } from "./preferences";

const slotStyle = { display: "contents" } as const;

function pipIsOpen(settings: AppSettings) {
  return visualizerPlacement(settings) === "pip";
}

function SidebarLayer({ children, transient }: { children: ReactElement; transient: boolean }) {
  // A retained workspace can have several hidden panels. Loading preferences
  // or changing an unrelated setting must not wake those workspace trees.
  const { data: pipOpen } = useFetchQuery({
    dataShape: "value",
    queryKey: APP_SETTINGS_QUERY_KEY,
    queryFn: () => loadAppSettingsFromStorage(),
    // App settings writes replace the cached snapshot. Match useAppSettings
    // without re-reading storage on every sidebar opening.
    immutableWhen: () => true,
    gcTime: Infinity,
    enabled: transient,
    subscribed: transient,
    select: pipIsOpen,
  });
  const elevated = transient && pipOpen === true;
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
