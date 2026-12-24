import React from "react";
import { useTranslation } from "react-i18next";
import { View, Text, ScrollView as RNScrollView } from "react-native";
import { ScrollView as GHScrollView } from "react-native-gesture-handler";
import { StyleSheet } from "react-native-unistyles";
import type { DiffLine } from "@/utils/tool-call-parsers";
import { diffLinePrefix } from "@/utils/diff-highlight";
import { syntaxTokenStyleFor } from "@/styles/syntax-token-styles";
import { inlineUnistylesStyle } from "@/styles/unistyles-inline-style";
import { getCodeInsets } from "./code-insets";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { isWeb } from "@/constants/platform";
import { DiffPresentationControl, useDiffPresentation } from "@/otto/diff/preferences"; // OTTO(structural-diff)
import {
  buildStructuralDiffRows,
  getStructuralDiffUnavailableReason,
  type DiffPresentation,
  type StructuralDiffInput,
} from "@/otto/diff/structural";
import { ScrollView } from "@/components/ui/scroll-view";

// Horizontal code scrolls through the shared ScrollView, which keeps its swipes from the mobile
// panels. Vertical section scrolling keeps its own scroller.
const SectionScrollView = isWeb ? RNScrollView : GHScrollView;

interface DiffViewerProps {
  diffLines: DiffLine[];
  emptyLabel?: string;
  fillAvailableHeight?: boolean;
  structuralSource?: Omit<StructuralDiffInput, "lines">; // OTTO(structural-diff)
  previewPresentation?: DiffPresentation; // OTTO(structural-diff)
}

function DiffLineRow({ line, wrap }: { line: DiffLine; wrap: boolean }) {
  const textStyle = wrap ? [styles.lineText, styles.wrappedText] : styles.lineText;
  const lineContainerStyle = React.useMemo(
    () => [
      styles.line,
      line.type === "header" && styles.headerLine,
      line.type === "add" && styles.addLine,
      line.type === "remove" && styles.removeLine,
      line.type === "context" && styles.contextLine,
    ],
    [line.type],
  );
  const plainLineTextStyle = React.useMemo(
    () => [
      styles.lineText,
      wrap && styles.wrappedText,
      line.type === "header" && styles.headerText,
      line.type === "add" && styles.addText,
      line.type === "remove" && styles.removeText,
      line.type === "context" && styles.contextText,
    ],
    [line.type, wrap],
  );

  const prefixStyle = React.useMemo(
    () => [
      line.type === "add" && styles.addText,
      line.type === "remove" && styles.removeText,
      line.type === "context" && styles.contextText,
    ],
    [line.type],
  );

  if (line.tokens) {
    return (
      <View style={lineContainerStyle}>
        <Text style={textStyle}>
          <Text style={prefixStyle}>{diffLinePrefix(line)}</Text>
          <DiffTokens tokens={line.tokens} lineType={line.type} />
        </Text>
      </View>
    );
  }

  return (
    <View style={lineContainerStyle}>
      {line.segments ? (
        <Text style={textStyle}>
          <Text style={line.type === "add" ? styles.addText : styles.removeText}>
            {line.content[0]}
          </Text>
          {line.segments.map((segment) => (
            <DiffSegment
              key={`${segment.changed ? "c" : "u"}:${segment.text}`}
              segment={segment}
              lineType={line.type}
            />
          ))}
        </Text>
      ) : (
        <Text style={plainLineTextStyle}>{line.content}</Text>
      )}
    </View>
  );
}

function DiffTokens({
  tokens,
  lineType,
}: {
  tokens: NonNullable<DiffLine["tokens"]>;
  lineType: DiffLine["type"];
}) {
  const keyed = React.useMemo(
    () => tokens.map((token, index) => ({ key: `${index}-${token.text}`, token })),
    [tokens],
  );
  return (
    <>
      {keyed.map(({ key, token }) => (
        <Text
          key={key}
          style={[
            token.style ? syntaxTokenStyleFor(token.style) : undefined,
            token.changed && wordHighlightStyle(lineType),
          ]}
        >
          {token.text}
        </Text>
      ))}
    </>
  );
}

function wordHighlightStyle(lineType: DiffLine["type"]) {
  if (lineType === "add") return styles.addHighlight;
  if (lineType === "remove") return styles.removeHighlight;
}

function DiffSegment({
  segment,
  lineType,
}: {
  segment: NonNullable<DiffLine["segments"]>[number];
  lineType: DiffLine["type"];
}) {
  const segmentStyle = React.useMemo(
    () => [
      lineType === "add" ? styles.addText : styles.removeText,
      segment.changed && wordHighlightStyle(lineType),
    ],
    [lineType, segment.changed],
  );
  return <Text style={segmentStyle}>{segment.text}</Text>;
}

export function DiffViewer({
  diffLines,
  emptyLabel,
  fillAvailableHeight = false,
  structuralSource,
  previewPresentation, // OTTO(structural-diff)
}: DiffViewerProps) {
  const { t } = useTranslation();
  const [scrollViewWidth, setScrollViewWidth] = React.useState(0);
  const resolvedEmptyLabel = emptyLabel ?? t("diffViewer.empty");
  // OTTO(structural-diff): compact review surfaces keep their established line renderer.
  const { presentation: selectedPresentation, select } = useDiffPresentation();
  const presentation = previewPresentation ?? selectedPresentation;
  const structural = React.useMemo(() => {
    if (!structuralSource || presentation !== "structural") return null;
    const input = { ...structuralSource, lines: diffLines };
    const reason = getStructuralDiffUnavailableReason(input);
    const rows = reason
      ? null
      : buildStructuralDiffRows(input).map((row, index) => ({
          row,
          key:
            row.kind === "header"
              ? `header:${row.content}:${index}`
              : `pair:${row.left?.content}:${row.right?.content}:${index}`,
        }));
    return { reason, rows };
  }, [diffLines, presentation, structuralSource]);
  const handleInnerLayout = React.useCallback(
    (e: { nativeEvent: { layout: { width: number } } }) =>
      setScrollViewWidth(e.nativeEvent.layout.width),
    [],
  );

  const outerScrollStyle = React.useMemo(
    () => [styles.verticalScroll, fillAvailableHeight && styles.fillHeight],
    [fillAvailableHeight],
  );
  const linesContainerStyle = React.useMemo(
    () => [
      styles.linesContainer,
      scrollViewWidth > 0 && inlineUnistylesStyle({ minWidth: scrollViewWidth }),
    ],
    [scrollViewWidth],
  );
  const keyedDiffLines = React.useMemo(
    () => diffLines.map((line, index) => ({ key: `${index}-${line.type}-${line.content}`, line })),
    [diffLines],
  );
  const webVerticalContentStyle = React.useMemo(
    () => [styles.verticalContent, fillAvailableHeight && styles.fillHeight],
    [fillAvailableHeight],
  );

  if (!diffLines.length) {
    return (
      <View style={styles.emptyState}>
        <Text style={styles.emptyText}>{resolvedEmptyLabel}</Text>
      </View>
    );
  }

  // OTTO(structural-diff): the short Settings sample fits its card. Full reviews
  // retain their scrollable columns and preserve unwrapped source lines.
  const preview = previewPresentation !== undefined;
  const cellStyle = preview ? styles.previewCell : styles.structuralCell;
  const lines = (
    <View
      style={preview ? styles.previewLines : linesContainerStyle}
      dataSet={CODE_SURFACE_DATASET}
    >
      {structural?.rows
        ? structural.rows.map(({ row, key }) =>
            row.kind === "header" ? (
              <Text key={key} style={styles.headerText}>
                {row.content}
              </Text>
            ) : (
              <View style={styles.structuralRow} key={key}>
                <View style={cellStyle}>
                  {row.left ? <DiffLineRow line={row.left} wrap={preview} /> : null}
                </View>
                <View style={cellStyle}>
                  {row.right ? <DiffLineRow line={row.right} wrap={preview} /> : null}
                </View>
              </View>
            ),
          )
        : keyedDiffLines.map(({ key, line }) => (
            <DiffLineRow key={key} line={line} wrap={preview} />
          ))}
    </View>
  );

  const horizontalScroll = preview ? (
    lines
  ) : (
    <ScrollView
      horizontal
      nestedScrollEnabled
      showsHorizontalScrollIndicator
      contentContainerStyle={styles.horizontalContent}
      onLayout={handleInnerLayout}
    >
      {lines}
    </ScrollView>
  );

  // OTTO(structural-diff): capped tool details own vertical scrolling, but
  // their review controls and structural fallback message still belong here.
  const content = fillAvailableHeight ? (
    <SectionScrollView
      style={outerScrollStyle}
      contentContainerStyle={webVerticalContentStyle}
      nestedScrollEnabled
      showsVerticalScrollIndicator
    >
      {horizontalScroll}
    </SectionScrollView>
  ) : (
    horizontalScroll
  );

  if (!structuralSource) return content;
  return (
    <View style={fillAvailableHeight ? styles.fillHeight : undefined}>
      {!preview ? <DiffPresentationControl value={presentation} onChange={select} /> : null}
      {structural?.reason ? <Text style={styles.structuralNotice}>{structural.reason}</Text> : null}
      {content}
    </View>
  );
}

const styles = StyleSheet.create((theme) => {
  const insets = getCodeInsets(theme);

  return {
    structuralRow: { flexDirection: "row" },
    structuralCell: { flex: 1, minWidth: 180 },
    previewCell: { flex: 1, minWidth: 0 },
    previewLines: { minWidth: 0, padding: insets.padding },
    wrappedText: {
      minWidth: 0,
      ...(isWeb ? { whiteSpace: "pre-wrap", overflowWrap: "anywhere" } : null),
    },
    structuralNotice: { color: theme.colors.foregroundMuted, paddingHorizontal: theme.spacing[2] },
    verticalScroll: {},
    fillHeight: {
      flex: 1,
      minHeight: 0,
    },
    verticalContent: {
      flexGrow: 1,
      paddingBottom: insets.extraBottom,
    },
    horizontalContent: {
      flexDirection: "column" as const,
      paddingRight: insets.extraRight,
    },
    linesContainer: {
      alignSelf: "flex-start",
      padding: insets.padding,
    },
    line: {
      minWidth: "100%",
      paddingHorizontal: 0,
      paddingVertical: theme.spacing[1],
    },
    lineText: {
      fontFamily: theme.fontFamily.mono,
      fontSize: theme.fontSize.code,
      color: theme.colors.foreground,
      ...(isWeb
        ? {
            whiteSpace: "pre",
            overflowWrap: "normal",
          }
        : null),
    },
    headerLine: {
      backgroundColor: theme.colors.surface1,
    },
    headerText: {
      color: theme.colors.foregroundMuted,
    },
    addLine: {
      backgroundColor: "rgba(46, 160, 67, 0.15)",
    },
    addText: {
      color: theme.colors.foreground,
    },
    removeLine: {
      backgroundColor: "rgba(248, 81, 73, 0.1)",
    },
    removeText: {
      color: theme.colors.foreground,
    },
    addHighlight: {
      backgroundColor: "rgba(46, 160, 67, 0.4)",
    },
    removeHighlight: {
      backgroundColor: "rgba(248, 81, 73, 0.35)",
    },
    contextLine: {
      backgroundColor: theme.colors.surface1,
    },
    contextText: {
      color: theme.colors.foregroundMuted,
    },
    emptyState: {
      padding: theme.spacing[4],
      alignItems: "center" as const,
      justifyContent: "center" as const,
    },
    emptyText: {
      fontSize: theme.fontSize.base,
      color: theme.colors.foregroundMuted,
    },
  };
});
