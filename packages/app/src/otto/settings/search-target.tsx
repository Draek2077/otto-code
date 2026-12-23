import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  AccessibilityInfo,
  findNodeHandle,
  type ScrollView,
  type Text,
  type TextProps,
  type View,
} from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { AppearanceText } from "@/appearance/text";
import { isWeb } from "@/constants/platform";
import type { SettingResult } from "./search-catalog";

interface Target {
  item: Pick<SettingResult, "id" | "label" | "searchKey" | "reveal">;
  claim(): boolean;
  scroll: RefObject<ScrollView | null>;
  content: RefObject<View | null>;
}
export const SearchTarget = createContext<Target | null>(null);

// A page can render the same label twice (host default and project override).
// Keep one request alive through loading and catalog refreshes, until the destination changes.
export function useSettingsTarget(item: SettingResult | undefined) {
  const scroll = useRef<ScrollView>(null);
  const content = useRef<View>(null);
  const { id, label, searchKey, reveal } = item ?? {};
  return useMemo(() => {
    if (!id || !label) return null;
    let claimed = false;
    return {
      item: { id, label, searchKey, reveal },
      scroll,
      content,
      claim() {
        if (claimed) return false;
        claimed = true;
        return true;
      },
    };
  }, [id, label, searchKey, reveal]);
}

export function useRequestedSettingsGroup(label: string) {
  const target = useContext(SearchTarget);
  return target?.item.reveal === label ? target.item.id : null;
}

// The route has already been checked against the owning section or plugin.
// Match the same localized title rendered by the canonical row, never a control value.
export function SettingsLabel({ searchKey, style, ...props }: TextProps & { searchKey?: string }) {
  const target = useContext(SearchTarget);
  // Settings stays mounted while editing fonts. Both label paths need the web typography subscription.
  if (!target || target.item.label !== props.children || target.item.searchKey !== searchKey)
    return <AppearanceText {...props} style={style} />;
  return <RequestedLabel key={target.item.id} {...props} style={style} target={target} />;
}

function RequestedLabel({ target, style, ...props }: TextProps & { target: Target }) {
  const ref = useRef<Text>(null);
  const [highlight, setHighlight] = useState(false);
  const [layout, setLayout] = useState(0);
  const done = useRef(false);
  const handleLayout = useCallback(() => {
    if (!done.current) setLayout((v) => v + 1);
  }, []);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || done.current) return;
    let live = true;
    const mark = () => {
      done.current = true;
      setHighlight(true);
    };
    if (isWeb) {
      const element = node as unknown as HTMLElement;
      if (!element.isConnected || !target.claim()) return;
      element.tabIndex = -1;
      element.scrollIntoView?.({ block: "center" });
      element.focus({ preventScroll: true });
      mark();
    } else {
      const content = target.content.current;
      if (!content) return;
      node.measureLayout(content, (_x, y, width, height) => {
        if (!live || !target.scroll.current || !width || !height || !target.claim()) return;
        target.scroll.current.scrollTo({ y: Math.max(0, y - 24), animated: true });
        const handle = findNodeHandle(node);
        if (handle !== null) AccessibilityInfo.setAccessibilityFocus(handle);
        mark();
      });
    }
    return () => {
      live = false;
    };
  }, [target, layout]);
  useLayoutEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(false), 1800);
    return () => clearTimeout(timer);
  }, [highlight]);
  return (
    <AppearanceText
      {...props}
      ref={ref}
      onLayout={handleLayout}
      style={[style, highlight && styles.highlight]}
      testID={highlight ? "settings-search-highlight" : props.testID}
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  highlight: {
    backgroundColor: theme.colors.accent,
    color: theme.colors.accentForeground,
    borderRadius: theme.borderRadius.sm,
  },
}));
