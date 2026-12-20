import type { RefObject } from "react";
import type { LegendListRef } from "@legendapp/list/react-native";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useStableEvent } from "@/hooks/use-stable-event";
import { getStreamItemMessageId, type StreamItem } from "@/types/stream";

/** LegendList owns index measurement. Its rows include both history and the live head. */
export function useNativeMessageJump(input: {
  listRef: RefObject<LegendListRef | null>;
  rows: readonly StreamItem[];
  detach(): void;
}) {
  const active = useRetainedPanelActive();
  return useStableEvent((messageId: string) => {
    if (!active || !input.listRef.current) return;
    const index = input.rows.findIndex((item) => getStreamItemMessageId(item) === messageId);
    if (index < 0) return;
    input.detach();
    void input.listRef.current.scrollToIndex({ index, animated: false, viewPosition: 0.5 });
  });
}
