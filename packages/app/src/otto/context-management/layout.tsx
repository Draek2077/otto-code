import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ScrollView, View, type LayoutChangeEvent } from "react-native";
import { ResizeHandle } from "@/components/resize-handle";
import { CompactSettingsRows } from "@/components/settings";
import { Alert } from "@/components/ui/alert";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useContainerWidthBelow } from "@/hooks/use-container-width";
import { SPACING } from "@/styles/theme";
import { contextLayoutPreferences } from "./layout-store";
import {
  contextReadingWidth,
  contextRestoredWidth,
  contextSummaryRatio,
  contextSummarySplit,
  MIN_CONTEXT_SPLIT_WIDTH,
} from "./layout-preferences";
import { styles } from "./styles";

// The app shell and other workspace panes can take most of a desktop window.
export function useContextLayout() {
  const compact = useIsCompactFormFactor();
  const { isBelow, onLayout } = useContainerWidthBelow(MIN_CONTEXT_SPLIT_WIDTH + 2 * SPACING[4], {
    initialIsBelow: false,
  });
  const measure = useCallback(
    (event: LayoutChangeEvent) => {
      if (event.nativeEvent.layout.height > 0) onLayout(event);
    },
    [onLayout],
  );
  return { compact: compact || isBelow, measure };
}

interface LayoutProps {
  compact: boolean;
  header: ReactNode;
  summary: ReactNode;
  tree: ReactNode;
  detail: ReactNode;
}
function DesktopContextLayout({ header, summary, tree, detail }: Omit<LayoutProps, "compact">) {
  const [model] = useState(contextLayoutPreferences);
  const preference = useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  useEffect(() => {
    void model.load();
  }, [model]);
  const [geometry, setGeometry] = useState({ width: 0, height: 0 });
  const [controlsHeight, setControlsHeight] = useState(0);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const [previewRatio, setPreviewRatio] = useState<number | null>(null);
  const available = Math.max(0, geometry.width - 1);
  const width =
    previewWidth === null
      ? contextRestoredWidth(preference.width, available)
      : contextReadingWidth(previewWidth, available);
  const ratio = contextSummarySplit(
    geometry.height,
    controlsHeight,
    previewRatio ?? preference.summaryRatio,
  );
  const measureControls = useCallback((event: LayoutChangeEvent) => {
    const { width: measuredWidth, height } = event.nativeEvent.layout;
    if (measuredWidth > 0 && height > 0) setControlsHeight(Math.ceil(height));
  }, []);
  const measure = useCallback((event: LayoutChangeEvent) => {
    const { width: measuredWidth, height } = event.nativeEvent.layout;
    // Parking/hidden geometry cannot overwrite a user's desktop reading preference.
    if (measuredWidth > 0 && height > 0) setGeometry({ width: measuredWidth, height });
  }, []);
  const widthSizes = useMemo(
    () => (available > 0 ? [width / available, 1 - width / available] : [0.5, 0.5]),
    [width, available],
  );
  const heightSizes = useMemo(() => (ratio === null ? [] : [ratio, 1 - ratio]), [ratio]);
  const widthPreview = useCallback(
    (_group: string, sizes: number[]) => {
      if (available > 0 && preference.loaded)
        setPreviewWidth(contextReadingWidth((sizes[0] ?? 0.5) * available, available));
    },
    [available, preference.loaded],
  );
  const widthCommit = useCallback(
    (_group: string, sizes: number[]) => {
      if (available > 0 && preference.loaded)
        void model.set({ width: contextReadingWidth((sizes[0] ?? 0.5) * available, available) });
      setPreviewWidth(null);
    },
    [available, model, preference.loaded],
  );
  const heightPreview = useCallback(
    (_group: string, sizes: number[]) => {
      if (geometry.height > 0 && preference.loaded)
        setPreviewRatio(contextSummaryRatio(sizes[0] ?? 0.5));
    },
    [geometry.height, preference.loaded],
  );
  const heightCommit = useCallback(
    (_group: string, sizes: number[]) => {
      const summaryRatio = contextSummarySplit(geometry.height, controlsHeight, sizes[0] ?? 0.5);
      if (summaryRatio !== null && preference.loaded) void model.set({ summaryRatio });
      setPreviewRatio(null);
    },
    [geometry.height, controlsHeight, model, preference.loaded],
  );
  const sidebarStyle = useMemo(() => [styles.readingSidebar, { width }], [width]);
  const headerStyle = useMemo(
    () => [styles.readingSummary, { height: Math.round((geometry.height - 1) * (ratio ?? 0)) }],
    [geometry.height, ratio],
  );
  const overview = (
    <>
      <View onLayout={measureControls} testID="context-reading-controls">
        {header}
      </View>
      {summary}
    </>
  );
  const summaryPane =
    ratio !== null ? (
      <>
        <ScrollView
          style={headerStyle}
          contentContainerStyle={styles.paneContent}
          testID="context-reading-summary"
        >
          {overview}
        </ScrollView>
        <ResizeHandle
          direction="vertical"
          groupId="context-summary"
          index={0}
          sizes={heightSizes}
          containerSize={geometry.height - 1}
          onPreviewResizeSplit={heightPreview}
          onResizeSplit={heightCommit}
          testID="context-summary-splitter"
        />
      </>
    ) : null;
  return (
    <View style={[styles.content, styles.desktop]}>
      {preference.error ? <Alert variant="warning" description={preference.error} /> : null}
      <View style={styles.readingSplit} onLayout={measure}>
        <CompactSettingsRows.Provider value>
          <View style={sidebarStyle} testID="context-reading-sidebar">
            {summaryPane}
            <ScrollView
              style={styles.page}
              contentContainerStyle={
                ratio !== null ? styles.readingTreeContent : styles.paneContent
              }
            >
              {ratio === null ? overview : null}
              {tree}
            </ScrollView>
          </View>
        </CompactSettingsRows.Provider>
        <ResizeHandle
          direction="horizontal"
          groupId="context-reading"
          index={0}
          sizes={widthSizes}
          containerSize={available}
          onPreviewResizeSplit={widthPreview}
          onResizeSplit={widthCommit}
          testID="context-reading-splitter"
        />
        <ScrollView style={styles.readingDetail} contentContainerStyle={styles.paneContent}>
          {detail}
        </ScrollView>
      </View>
    </View>
  );
}
/** Independent reading panes reuse Paseo's pointer/touch splitter. Compact remains a drill-down. */
export function ContextLayout({ compact, header, summary, tree, detail }: LayoutProps) {
  if (compact)
    return (
      <ScrollView style={styles.page} contentContainerStyle={styles.content}>
        <CompactSettingsRows.Provider value>
          {header}
          {summary}
          {tree}
        </CompactSettingsRows.Provider>
        {detail}
      </ScrollView>
    );
  return <DesktopContextLayout header={header} summary={summary} tree={tree} detail={detail} />;
}
