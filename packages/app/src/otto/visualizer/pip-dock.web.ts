import { useId, useLayoutEffect, useState, type RefObject } from "react";
import { create } from "zustand";
import { isDev } from "@/constants/platform";
import type { VisualizerSize } from "./geometry";

interface Scope {
  serverId: string;
  workspaceId: string;
}
interface Chat extends Scope {
  id: string;
  node: HTMLDivElement;
  focused: boolean;
}

// Measure the outer viewport, which doesn't shrink when its conversation
// reserves space. Keep the workspace's 400px center target beside the graph.
function layout(chat: DOMRect, size: VisualizerSize) {
  if (chat.width <= 0 || chat.height <= 0) return null;
  const gap = Math.min(8, chat.width / 8, chat.height / 12);
  const beside = chat.width >= 400 + size.width + 2 * gap;
  const width = Math.min(size.width, chat.width - 2 * gap);
  const height = Math.min(
    size.height,
    beside
      ? chat.height - 2 * gap
      : Math.min(chat.height / 2, Math.max(36, Math.floor(chat.height / 3))),
  );
  return {
    box: {
      x: beside ? chat.right - gap - width : chat.left + (chat.width - width) / 2,
      y: chat.top + gap,
      width,
      height,
    },
    inset: { marginRight: beside ? width + 2 * gap : 0, marginTop: beside ? 0 : height + 2 * gap },
  };
}

// The window owns the one live guest. A chat only offers a rectangle, so
// changing panes never reparents an iframe/webview or remounts the transcript.
function createDock() {
  return create<{
    chats: Chat[];
    dock: { id: string; layout: ReturnType<typeof layout> } | null;
  }>(() => ({ chats: [], dock: null }));
}

declare global {
  var __ottoDevVisualizerDock: ReturnType<typeof createDock> | undefined;
}

// A retained chat and a newly loaded window frame must use the same registry.
const useDock = isDev ? (globalThis.__ottoDevVisualizerDock ??= createDock()) : createDock();

export function useChatPipInset(
  root: RefObject<HTMLDivElement | null>,
  { serverId, workspaceId }: Scope,
  active: boolean,
  focused: boolean,
) {
  const id = useId();
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || !active) return;
    const chat = { id, node, serverId, workspaceId, focused };
    useDock.setState(({ chats }) => ({ chats: [...chats, chat] }));
    return () => {
      useDock.setState(({ chats }) => ({ chats: chats.filter((item) => item !== chat) }));
    };
  }, [id, root, serverId, workspaceId, active, focused]);
  // RetainedChatContent freezes after the first inactive render. Drop the
  // inset in that render, before the window transfers it to another chat.
  return useDock(({ dock }) => (active && dock?.id === id ? dock.layout?.inset : undefined));
}

export function usePipDock(
  { serverId, workspaceId }: Scope,
  { width, height }: VisualizerSize,
  shown: boolean,
) {
  const chat = useDock(({ chats }) => {
    const candidates = chats.filter(
      (item) => item.serverId === serverId && item.workspaceId === workspaceId,
    );
    return candidates.find((item) => item.focused) ?? candidates[0];
  });
  const [floating, setFloating] = useState<string | null>(null);
  const docked = shown && chat && floating !== chat.id;
  useLayoutEffect(() => {
    if (!docked) return;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const rect = chat.node.getBoundingClientRect();
      useDock.setState({ dock: { id: chat.id, layout: layout(rect, { width, height }) } });
    };
    measure();
    const observer = new ResizeObserver(measure);
    // Explorer can replace a same-width left sidebar. The chat moves while
    // keeping its width, so observe the containing splits as well.
    for (let node: HTMLElement | null = chat.node; node; node = node.parentElement) {
      observer.observe(node);
    }
    window.addEventListener("resize", measure);
    return () => {
      disposed = true;
      observer.disconnect();
      window.removeEventListener("resize", measure);
      useDock.setState({ dock: null });
    };
  }, [chat, docked, width, height]);
  const box = useDock(({ dock }) => dock?.layout?.box);
  return {
    box,
    float: () => setFloating(chat?.id ?? null),
    redock: chat && floating === chat.id ? () => setFloating(null) : null,
  };
}
