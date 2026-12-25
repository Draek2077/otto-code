import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { suspendBrowserSurfacePointerEvents } from "@/desktop/browser/resident-webviews";
import { getIsElectron } from "@/constants/platform";
import { useAppSettings } from "@/hooks/use-settings";
import { hasActiveOverlay, subscribeOverlays } from "@/keyboard";
import { getOverlayRoot } from "@/lib/overlay-root";
import { WindowChromeRootRegion, useSidebarWindowChrome } from "@/utils/desktop-window";

type Side = "left" | "right";
const DWELL_MS = 300;
const TITLEBAR_HEIGHT = 48;
const EDGE_WIDTH = 2;
const SLIDE_MS = 150;
const panelStyle = (side: Side) =>
  ({
    position: "absolute",
    top: 0,
    bottom: 0,
    [side]: 0,
    display: "flex",
    pointerEvents: "auto",
    // Above Visualizer PiP (1), below menus (10) and dialogs (20).
    zIndex: 2,
    boxShadow: "0 0 18px rgba(0,0,0,0.20)",
  }) as const;
const sides = { left: panelStyle("left"), right: panelStyle("right") };

// Each listener belongs to the active, collapsed panel. Neither hovering nor
// leaving changes the saved layout, including in focus mode.
export function useSidebarPeek(side: Side, eligible: boolean) {
  const enabled = useAppSettings().settings.sidebarEdgeReveal;
  const { fillsScreen, topRight } = useSidebarWindowChrome();
  // Below custom Windows/Linux title bars, the full Explorer rail stays
  // available for tabs and the host's own window buttons remain unobstructed.
  const style = useMemo(
    () => (side === "right" && topRight ? { ...sides.right, top: topRight.height } : sides[side]),
    [side, topRight],
  );
  const listening = eligible && enabled && fillsScreen && getIsElectron();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const visible = open && listening;
  useLayoutEffect(() => {
    if (!listening) {
      setOpen(false);
      return;
    }

    // Electron guests own their mouse events. Only when a guest is presented,
    // let the host receive the two outer pixels, without resizing the page.
    const edge = document.createElement("div");
    edge.dataset.sidebarEdge = side;
    const edgeStyle = document.createElement("style");
    edgeStyle.textContent = `body:has([data-paseo-browser-surface]:not([inert])) [data-sidebar-edge="${side}"] {
      position:absolute; top:${TITLEBAR_HEIGHT}px; bottom:0; ${side}:0; width:${EDGE_WIDTH}px; pointer-events:auto;
    }`;
    edge.appendChild(edgeStyle);
    if (!visible) getOverlayRoot().appendChild(edge);
    const release = visible ? suspendBrowserSurfacePointerEvents() : null;
    let timer: number | undefined;
    let last: MouseEvent | null = null;
    const away = side === "left" ? "translateX(-100%)" : "translateX(100%)";
    const slide =
      visible && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? panel.current?.animate([{ transform: away }, { transform: "translateX(0)" }], {
            duration: SLIDE_MS,
            easing: "ease-out",
            fill: "both",
          })
        : undefined;
    const cancel = () => {
      window.clearTimeout(timer);
      timer = undefined;
      if (slide?.onfinish) {
        slide.onfinish = null;
        slide.reverse();
      }
    };
    function dismiss() {
      // Keep the final offscreen frame until React unmounts the portal.
      // Cancelling here would restore the fully open transform for one paint.
      window.clearTimeout(timer);
      if (slide) slide.onfinish = null;
      setOpen(false);
    }
    function update() {
      const mouse = last;
      if (!mouse || mouse.buttons || hasActiveOverlay()) {
        cancel();
        return;
      }
      const { clientX: x, clientY: y } = mouse;
      const onEdge =
        y >= TITLEBAR_HEIGHT &&
        (side === "left" ? x < EDGE_WIDTH : x >= window.innerWidth - EDGE_WIDTH);
      // Measure the settled width, not the moving edge of the slide animation.
      // The user can move into the panel faster than the transition finishes.
      const width = panel.current?.offsetWidth ?? 0;
      const inside = side === "left" ? x <= width : x >= window.innerWidth - width;
      if (visible ? onEdge || inside : !onEdge) {
        cancel();
        return;
      }
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        if (!visible) {
          setOpen(true);
        } else if (slide) {
          slide.onfinish = dismiss;
          slide.reverse();
        } else {
          dismiss();
        }
      }, DWELL_MS);
    }
    function track(event: MouseEvent) {
      last = event;
      update();
    }
    edge.addEventListener("mouseleave", cancel);
    const unsubscribe = subscribeOverlays(update);
    document.addEventListener("mousemove", track, true);
    document.addEventListener("mousedown", track, true);
    document.addEventListener("mouseup", track, true);
    document.addEventListener("mouseleave", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      window.clearTimeout(timer);
      if (slide) {
        slide.onfinish = null;
        slide.cancel();
      }
      unsubscribe();
      edge.remove();
      release?.();
      document.removeEventListener("mousemove", track, true);
      document.removeEventListener("mousedown", track, true);
      document.removeEventListener("mouseup", track, true);
      document.removeEventListener("mouseleave", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [listening, side, visible]);
  function render(children: ReactNode) {
    if (!visible) return children;
    return createPortal(
      <div ref={panel} data-testid={"sidebar-peek-" + side} style={style}>
        <WindowChromeRootRegion corners={side === "left" ? "top-left" : "none"}>
          {children}
        </WindowChromeRootRegion>
      </div>,
      getOverlayRoot(),
    );
  }
  return { visible, render };
}
