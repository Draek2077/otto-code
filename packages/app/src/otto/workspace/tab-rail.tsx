import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ScrollView,
  StyleSheet as RNStyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import Svg, { Path } from "react-native-svg";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { smallIconButtonChromeFrameSize } from "@/components/ui/icon-button-chrome";
import { TitlebarDragSurface } from "@/components/desktop/titlebar-drag-surface";
import { HEADER_INNER_HEIGHT, WORKSPACE_SECONDARY_HEADER_HEIGHT } from "@/constants/layout";
import { isWeb } from "@/constants/platform";
import { useSettings, persistAppSettings } from "@/hooks/use-settings";
import { usePointerCapabilities } from "@/hooks/pointer-capabilities";
import { useCenterChromeLayout } from "@/shell-layout/provider";
import { useWorkspaceLayoutStore } from "@/stores/workspace-layout-store";
import {
  clampWorkspaceTabRailWidth,
  WORKSPACE_TABS_RAIL_MIN_WIDTH,
  WORKSPACE_TABS_RAIL_MAX_WIDTH,
  type TabOrientation,
} from "./tab-preferences";

export function usePaneTabOrientation({
  workspaceKey,
  pane,
  desktop,
  hasCompactHeader,
  missingDirectory,
}: {
  workspaceKey: string;
  pane: { id: string; tabOrientation?: TabOrientation } | null | undefined;
  desktop: boolean;
  hasCompactHeader: boolean;
  missingDirectory?: boolean;
}) {
  const paneId = pane?.id;
  const { headerVariant } = useCenterChromeLayout();
  const defaultOrientation = useSettings((s) => s.defaultTabOrientation);
  const vertical = (pane?.tabOrientation ?? defaultOrientation) === "vertical";
  const toggle = useCallback(() => {
    if (paneId)
      useWorkspaceLayoutStore
        .getState()
        .setPaneTabOrientation(workspaceKey, paneId, vertical ? "horizontal" : "vertical");
  }, [paneId, vertical, workspaceKey]);
  const showRail =
    desktop && vertical && !missingDirectory && (!hasCompactHeader || headerVariant === "full");
  return { showRail, toggle };
}

// The first horizontal tab already supplies the trailing inset.
export const TAB_EDGE_INSET = 4;
export const TAB_TOGGLE_WIDTH = TAB_EDGE_INSET + smallIconButtonChromeFrameSize();
export function TabOrientationToggleButton({
  vertical,
  onToggle,
}: {
  vertical: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const label = vertical
    ? t("workspace.tabs.orientation.switchToHorizontal")
    : t("workspace.tabs.orientation.switchToVertical");
  return (
    <View style={[s.toggle, vertical && s.railToggle]}>
      <ToolbarButton label={label} testID="workspace-tab-orientation-toggle" onPress={onToggle}>
        {/* Otto 0.9's Material Symbols Tabs glyph, distinct from both split commands. */}
        <Svg
          width={14}
          height={14}
          viewBox="0 -960 960 960"
          style={vertical ? plain.rotated : undefined}
        >
          <Path
            fill={s.icon.color}
            d="M180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h600q24 0 42 18t18 42v600q0 24-18 42t-42 18H180Zm0-60h600v-313H180v313Zm0-373h600v-227H180v227Zm381-137h189v-60H561v60ZM180-553v-227 227Z"
          />
        </Svg>
      </ToolbarButton>
    </View>
  );
}

// The 0.9 rail scales its 14px icon, 8px insets, 22px close target and 7px
// character estimate together. Empty and short lists share the same floor.
export function contentRailWidth(labels: ReadonlyArray<{ label: string }>) {
  const longest = labels.reduce((length, item) => Math.max(length, item.label.length), 0);
  return clampWorkspaceTabRailWidth(1.5 * (14 + 2 * 8 + 22 + longest * 7));
}

function saveWidth(width: number | null) {
  void persistAppSettings({ verticalTabRailWidth: width }).catch((error: unknown) => {
    console.error("Failed to save the tab rail width", error);
  });
}

function useRailResize(automaticWidth: number) {
  const stored = useSettings((s) => s.verticalTabRailWidth);
  const width = stored ?? automaticWidth;
  const liveWidth = useSharedValue(width);
  const start = useSharedValue(width);
  const pointerStart = useSharedValue(0);
  const measured = useSharedValue(width);
  const dragging = useSharedValue(false);
  useEffect(() => {
    if (!dragging.value) liveWidth.value = width;
  }, [width, dragging, liveWidth]);
  const measure = useCallback(
    (event: LayoutChangeEvent) => {
      if (event.nativeEvent.layout.width > 0) measured.value = event.nativeEvent.layout.width;
    },
    [measured],
  );
  const animated = useAnimatedStyle(() => ({ width: liveWidth.value }));
  const gesture = useMemo(
    () =>
      Gesture.Race(
        Gesture.Tap()
          .numberOfTaps(2)
          .runOnJS(true)
          .onEnd((_event, success) => {
            if (success) saveWidth(null);
          }),
        Gesture.Pan()
          .minDistance(2)
          .hitSlop({ left: 6, right: 0, top: 0, bottom: 0 })
          // The web pan recognizer resets translation when the drag activates. Anchor to the press.
          .onBegin((event) => {
            "worklet";
            pointerStart.value = event.absoluteX;
          })
          .onStart(() => {
            "worklet";
            dragging.value = true;
            start.value = measured.value;
          })
          .onUpdate((event) => {
            "worklet";
            liveWidth.value = Math.round(
              Math.min(
                WORKSPACE_TABS_RAIL_MAX_WIDTH,
                Math.max(
                  WORKSPACE_TABS_RAIL_MIN_WIDTH,
                  start.value + event.absoluteX - pointerStart.value,
                ),
              ),
            );
          })
          .onFinalize((_event, success) => {
            "worklet";
            if (!dragging.value) return;
            dragging.value = false;
            if (success && liveWidth.value !== Math.round(start.value))
              scheduleOnRN(saveWidth, liveWidth.value);
            else liveWidth.value = width;
          }),
      ),
    [dragging, start, pointerStart, measured, liveWidth, width],
  );
  return { gesture, animated, measure };
}

export const TAB_RAIL_ITEM_HEIGHT = HEADER_INNER_HEIGHT - 4;

export function WorkspaceDesktopTabsRail({
  labels,
  activeIndex,
  children,
}: {
  labels: ReadonlyArray<{ label: string }>;
  activeIndex: number;
  children: [ReactNode, ReactNode];
}) {
  const { t } = useTranslation();
  const { finePointer } = usePointerCapabilities();
  const { gesture, animated, measure } = useRailResize(contentRailWidth(labels));
  const [highlight, setHighlight] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leave = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setHighlight(false);
  }, []);
  const enter = useCallback(() => {
    if (timer.current === null) timer.current = setTimeout(() => setHighlight(true), 100);
  }, []);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const [height, setHeight] = useState(0);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => setHeight(event.nativeEvent.layout.height),
    [],
  );
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y;
  }, []);
  useEffect(() => {
    if (!height || activeIndex < 0) return;
    const top = 4 + activeIndex * TAB_RAIL_ITEM_HEIGHT;
    const bottom = top + TAB_RAIL_ITEM_HEIGHT;
    if (top < offset.current) scroll.current?.scrollTo({ y: top - 4, animated: false });
    else if (bottom > offset.current + height)
      scroll.current?.scrollTo({ y: bottom - height + 4, animated: false });
  }, [activeIndex, height]);
  const outer = useMemo(() => [plain.outer, animated], [animated]);
  return (
    <Animated.View testID="workspace-tabs-rail" onLayout={measure} style={outer}>
      <View style={s.surface}>
        <View pointerEvents="none" style={s.hairline} />
        {highlight ? (
          <View
            testID="workspace-tabs-rail-splitter-highlight"
            pointerEvents="none"
            style={[s.hairline, s.accent]}
          />
        ) : null}
        <GestureDetector gesture={gesture}>
          <View
            testID="workspace-tabs-rail-splitter"
            role="separator"
            aria-orientation="vertical"
            accessibilityLabel={t("workspace.tabs.orientation.resize")}
            accessibilityHint={t("workspace.tabs.orientation.fit")}
            onPointerEnter={finePointer ? enter : undefined}
            onPointerLeave={finePointer ? leave : undefined}
            style={s.splitter}
          />
        </GestureDetector>
        <TitlebarDragSurface style={s.header}>{children[0]}</TitlebarDragSurface>
        <ScrollView
          ref={scroll}
          style={s.scroll}
          contentContainerStyle={s.content}
          onLayout={onLayout}
          onScroll={onScroll}
          scrollEventThrottle={16}
          testID="workspace-tabs-rail-scroll"
        >
          {children[1]}
        </ScrollView>
      </View>
    </Animated.View>
  );
}

const plain = RNStyleSheet.create({
  rotated: { transform: [{ rotate: "90deg" }] },
  outer: { height: "100%", maxWidth: "60%", flexShrink: 0 },
});
const s = StyleSheet.create((theme) => ({
  icon: { color: theme.colors.foregroundMuted },
  toggle: { paddingLeft: TAB_EDGE_INSET, justifyContent: "center" },
  railToggle: { paddingRight: TAB_EDGE_INSET },
  surface: { flex: 1, minHeight: 0, backgroundColor: theme.colors.surfaceSidebar },
  header: {
    flexDirection: "row",
    alignItems: "center",
    height: WORKSPACE_SECONDARY_HEADER_HEIGHT,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    paddingRight: 1,
  },
  hairline: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: theme.colors.border,
  },
  accent: { backgroundColor: theme.colors.accent },
  splitter: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    width: 8,
    zIndex: 20,
    ...(isWeb ? ({ cursor: "col-resize" } as object) : {}),
  },
  scroll: { flex: 1, minHeight: 0 },
  content: { paddingLeft: theme.spacing[1], paddingVertical: theme.spacing[1] },
}));
