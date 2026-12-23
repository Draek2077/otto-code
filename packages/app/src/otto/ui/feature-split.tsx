import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { ResizeHandle } from "@/components/resize-handle";
import { inlineUnistylesStyle } from "@/styles/unistyles-inline-style";
import { Alert } from "@/components/ui/alert";

const initial = {
  knowledge: 320,
  architecture: 280,
  workflows: 280,
  preview: 280,
  artifacts: 324,
  schedules: 324,
  teams: 390,
};
type BrowserName = keyof typeof initial;

const detailMinimum = {
  teams: 460,
  architecture: 383,
  knowledge: 360,
  preview: 360,
  artifacts: 360,
  schedules: 360,
  workflows: 360,
};
function sidebarWidth(name: BrowserName, width: number, available: number) {
  const minDetail = detailMinimum[name];
  const minList = name === "architecture" ? 216 : 240;
  return Math.min(Math.max(minList, width), Math.max(0, available - minDetail));
}

// Each browser remembers one user preference across tabs. Temporary layout
// constraints and drag previews never replace it.
function createPreference(name: BrowserName) {
  const widthKey = `otto-${name}-sidebar-width`;
  const useWidth = create<{ width: number; loaded: boolean; error: boolean }>(() => ({
    width: initial[name],
    loaded: false,
    error: false,
  }));
  let widthLoad: Promise<void> | undefined;
  async function readWidth() {
    try {
      const raw = await AsyncStorage.getItem(widthKey);
      if (raw !== null) {
        const width = Number(raw);
        if (!Number.isFinite(width) || width <= 0) throw new Error("Invalid stored width");
        useWidth.setState({ width, loaded: true });
        return;
      }
      const old = name === "knowledge" ? await AsyncStorage.getItem("panel-state") : null;
      if (old && old.length < 2 * 1024 * 1024) {
        try {
          const width: unknown = JSON.parse(old)?.state?.projectKnowledgeSidebarWidth;
          if (typeof width === "number" && Number.isFinite(width)) useWidth.setState({ width });
        } catch {
          // An unreadable legacy preference stays intact.
        }
      }
      useWidth.setState({ loaded: true });
    } catch {
      useWidth.setState({ error: true });
    }
  }
  let writing = Promise.resolve();
  function saveWidth(width: number) {
    useWidth.setState({ width });
    if (!useWidth.getState().loaded) return;
    writing = writing
      .then(() => AsyncStorage.setItem(widthKey, String(width)))
      .catch(() => {
        useWidth.setState({ error: true });
      });
  }

  return {
    useWidth,
    load: () => {
      widthLoad ??= readWidth();
    },
    saveWidth,
  };
}
const preferences = {
  knowledge: createPreference("knowledge"),
  architecture: createPreference("architecture"),
  workflows: createPreference("workflows"),
  preview: createPreference("preview"),
  artifacts: createPreference("artifacts"),
  schedules: createPreference("schedules"),
  teams: createPreference("teams"),
};

interface FeatureSplitProps {
  name: BrowserName;
  listVisible: boolean;
  detailVisible: boolean;
  children: [ReactNode, ReactNode];
}

/** Keep both slots stable so resizing does not remount editors or discard a draft. */
export function FeatureSplit({ name, listVisible, detailVisible, children }: FeatureSplitProps) {
  const { useWidth, load, saveWidth } = preferences[name];
  const { width, error } = useWidth();
  useEffect(load, [load]);
  const split = listVisible && detailVisible;
  const group = name === "knowledge" ? "knowledge-reading" : name;
  const [available, setAvailable] = useState(0);
  const [preview, setPreview] = useState<number | null>(null);
  const measure = useCallback((event: LayoutChangeEvent) => {
    const measured = event.nativeEvent.layout.width;
    if (measured > 1) setAvailable(measured - 1);
  }, []);
  const visible = available ? sidebarWidth(name, preview ?? width, available) : initial[name];
  const sizes = useMemo(
    () => (available ? [visible / available, 1 - visible / available] : [0.4, 0.6]),
    [visible, available],
  );
  const sidebarStyle = useMemo(() => inlineUnistylesStyle({ width: visible }), [visible]);
  const move = useCallback(
    (_group: string, next: number[]) => {
      if (available && next[0] !== undefined) setPreview(next[0] * available);
    },
    [available],
  );
  const finish = useCallback(
    (_group: string, next: number[]) => {
      setPreview(null);
      if (!available || next[0] === undefined) return;
      const nextWidth = Math.round(sidebarWidth(name, next[0] * available, available));
      if (nextWidth > 0 && nextWidth !== Math.round(sidebarWidth(name, width, available)))
        saveWidth(nextWidth);
    },
    [available, name, saveWidth, width],
  );
  return (
    <View style={s.columns} onLayout={measure}>
      <View
        style={[
          s.pane,
          (split || name !== "teams") && s.sidebar,
          split ? sidebarStyle : s.fill,
          !listVisible && s.hidden,
        ]}
        testID={name === "knowledge" ? "knowledge-catalog-pane" : `${name}-sidebar`}
      >
        {error ? (
          <Alert variant="warning" description="This device could not save the sidebar width." />
        ) : null}
        {children[0]}
      </View>
      {split && available > 0 ? (
        <ResizeHandle
          direction="horizontal"
          groupId={group}
          index={0}
          sizes={sizes}
          containerSize={available}
          onPreviewResizeSplit={move}
          onResizeSplit={finish}
          testID={`${group}-splitter`}
        />
      ) : null}
      <View
        style={[s.pane, s.fill, s.detail, !detailVisible && s.hidden]}
        testID={name === "knowledge" ? "knowledge-document-pane" : `${name}-detail`}
      >
        {children[1]}
      </View>
    </View>
  );
}
const s = StyleSheet.create((theme) => ({
  columns: { flex: 1, minHeight: 0, minWidth: 0, flexDirection: "row" },
  pane: { minWidth: 0, minHeight: 0, flexShrink: 0 },
  fill: { flex: 1 },
  hidden: { display: "none" },
  sidebar: { backgroundColor: theme.colors.surfaceSidebar },
  detail: { backgroundColor: theme.colors.surface0 },
}));
