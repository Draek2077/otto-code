import { useCallback, useContext, useMemo, useRef, useState, type CSSProperties } from "react";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useVisualizerRendererVisible } from "./use-renderer-visible";
import { usePaneContext, usePaneFocus } from "@/panels/pane-context";
import { VisualizerBackgroundControls } from "./background-controls";
import { VisualizerGuest } from "./guest";
import type { VisualizerBackgroundProps } from "./background-types";
import { useChatBackgroundPointer } from "./background-pointer.web";
import { useVisualizerBackgroundState } from "./background-state";
import { VisualizerBackdropPeek } from "./chat-backdrop";
import { useChatPipInset } from "./pip-dock.web";
const ignoreState = () => {};
export function VisualizerBackground({
  serverId,
  workspaceId,
  agentId,
  children,
  enabled = false,
}: VisualizerBackgroundProps) {
  const active = useRetainedPanelActive(),
    visible = useVisualizerRendererVisible(),
    { tabId, host } = usePaneContext(),
    { isWorkspaceFocused, isPaneFocused } = usePaneFocus();
  const key = `${serverId}:${workspaceId}:${tabId}`;
  const hidden = useVisualizerBackgroundState((state) => state.hidden[key] === true);
  const setHidden = useVisualizerBackgroundState((state) => state.setHidden);
  const root = useRef<HTMLDivElement | null>(null),
    foreground = useRef<HTMLDivElement | null>(null);
  const inset = useChatPipInset(
    root,
    { serverId, workspaceId },
    active && visible && isWorkspaceFocused && host === "main" && !enabled,
    isPaneFocused,
  );
  const [peek, setPeek] = useState(false);
  const setBackdropPeek = useContext(VisualizerBackdropPeek);
  const updatePeek = useCallback(
    (value: boolean) => {
      setPeek(value);
      setBackdropPeek(value);
    },
    [setBackdropPeek],
  );
  const toggle = useCallback(() => setHidden(key, !hidden), [setHidden, key, hidden]);
  const restore = useCallback(() => setHidden(key, false), [setHidden, key]);
  useChatBackgroundPointer({
    rootRef: root,
    foregroundRef: foreground,
    enabled: enabled && active && visible,
    hidden,
    onPeek: updatePeek,
    onToggle: toggle,
    onRestore: restore,
  });
  const style = useMemo<CSSProperties>(
    () => ({
      flex: 1,
      display: "flex",
      minHeight: 0,
      minWidth: 0,
      position: "relative",
      marginTop: inset?.marginTop ?? 0,
      marginRight: inset?.marginRight ?? 0,
      zIndex: 1,
      opacity: opacity(enabled, hidden, peek),
      pointerEvents: enabled && hidden ? "none" : "auto",
    }),
    [enabled, hidden, peek, inset],
  );
  return (
    <div ref={root} style={rootStyle} data-testid="chat-visualizer-viewport">
      {enabled ? (
        <div style={backgroundStyle} data-testid="chat-visualizer-background">
          {active && visible ? (
            <VisualizerGuest
              key={`${serverId}:${workspaceId}:${tabId}`}
              serverId={serverId}
              workspaceId={workspaceId}
              placement="background"
              selectedId={agentId}
              follow={agentId === null}
              latestBubble={hidden}
              onState={ignoreState}
            />
          ) : null}
        </div>
      ) : null}
      <div ref={foreground} style={style}>
        {children}
      </div>
      {enabled ? (
        <div style={controlsStyle} data-chat-visualizer-controls>
          <VisualizerBackgroundControls
            serverId={serverId}
            workspaceId={workspaceId}
            hidden={hidden}
            toggle={toggle}
          />
        </div>
      ) : null}
    </div>
  );
}
function opacity(enabled: boolean, hidden: boolean, peek: boolean) {
  if (!enabled) return 1;
  if (hidden) return 0;
  return peek ? 0.25 : 0.8;
}
const rootStyle: CSSProperties = {
  position: "relative",
  flex: 1,
  minHeight: 0,
  minWidth: 0,
  display: "flex",
  overflow: "hidden",
};
const backgroundStyle: CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  overflow: "hidden",
};
const controlsStyle: CSSProperties = { position: "absolute", right: 16, top: 8, zIndex: 2 };
