import { useMemo } from "react";
import invariant from "tiny-invariant";
import { BrowserPane } from "@/desktop/browser/pane";
import { usePaneContext, usePaneFocus } from "@/panels/pane-context";
import { definePanel, type PanelDescriptor } from "@/panels/panel-registry";
import { createOttoBrowserTabIcon } from "@/otto/browser/tab-icon"; // OTTO(browser-favicon)
import { browserTabLabel } from "@/panels/tab-labels";
import { useBrowserStore } from "@/desktop/browser/store";
import { useWorkspaceDirectory } from "@/stores/session-store-hooks";
import { BrowserSurface } from "@/otto/browser/host/surface"; // OTTO(browser-host): positive persisted ownership precedes any native guest.
import { useHostBrowserBinding } from "@/otto/browser/host/ownership"; // OTTO(browser-host)

function useBrowserPanelDescriptor(target: {
  kind: "browser";
  browserId: string;
}): PanelDescriptor {
  const browser = useBrowserStore((state) => state.browsersById[target.browserId] ?? null);
  const url = browser?.url ?? "about:blank";
  const faviconUrl = browser?.faviconUrl ?? null;
  const pageUrl = browser?.url ?? null;
  const binding = useHostBrowserBinding(target.browserId); // OTTO(browser-host): host localhost/favicon requests stay on the host.
  const nativeIcon = binding.phase === "ready" && binding.value === null;
  // OTTO(browser-favicon): preserve Paseo descriptor ownership; icon fetching/decoding lives in Otto files.
  const icon = useMemo(
    () =>
      createOttoBrowserTabIcon(
        pageUrl && nativeIcon ? { browserId: target.browserId, faviconUrl, pageUrl } : null,
      ),
    [target.browserId, faviconUrl, pageUrl, nativeIcon],
  );
  const label = browserTabLabel({ title: browser?.title ?? "", url });

  return {
    label,
    subtitle: url,
    tooltip: url || label,
    titleState: "ready",
    icon,
    statusBucket: browser?.isLoading ? "running" : null,
  };
}

function BrowserPanel() {
  const { workspace, target } = usePaneContext();
  const { serverId, workspaceId } = workspace;
  const { focusPane, isInteractive } = usePaneFocus();
  const cwd = useWorkspaceDirectory(serverId, workspaceId);
  invariant(target.kind === "browser", "BrowserPanel requires browser target");
  return (
    <BrowserSurface
      browserId={target.browserId}
      serverId={serverId}
      workspaceId={workspaceId}
      cwd={cwd}
      isInteractive={isInteractive}
      onFocusPane={focusPane}
    >
      <BrowserPane
        browserId={target.browserId}
        serverId={serverId}
        workspaceId={workspaceId}
        cwd={cwd}
        isInteractive={isInteractive}
        onFocusPane={focusPane}
      />
    </BrowserSurface>
  );
}

export const browserPanelRegistration = definePanel("browser", {
  component: BrowserPanel,
  useDescriptor: useBrowserPanelDescriptor,
});
