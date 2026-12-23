import { useCallback, useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { sidebarShortcutColumns } from "./navigation-layout";

export interface ShortcutCellsProps {
  items: readonly { key: string; content: ReactNode }[];
}

export function ShortcutCells({ items }: ShortcutCellsProps) {
  const [columns, setColumns] = useState<1 | 2>(1);
  const measure = useCallback((event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width;
    // Hidden retained panels do not choose the visible sidebar's responsive layout.
    if (width > 0) setColumns(sidebarShortcutColumns(width));
  }, []);
  return (
    <View style={styles.grid} onLayout={measure} testID="sidebar-shortcuts-grid">
      {items.map((item) => (
        <View key={item.key} style={columns === 2 ? styles.half : styles.full}>
          {item.content}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", rowGap: 2 },
  half: { width: "50%", flexGrow: 0, flexShrink: 0, minWidth: 0 },
  full: { width: "100%", flexGrow: 0, flexShrink: 0, minWidth: 0 },
});
