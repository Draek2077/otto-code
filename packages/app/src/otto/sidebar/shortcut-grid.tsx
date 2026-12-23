import type { ReactNode, Ref } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { ShortcutCells } from "./shortcut-cells";

export function SidebarShortcutGrid({
  items,
  trailing,
  groupRef,
  style,
}: {
  items: readonly { key: string; content: ReactNode }[];
  trailing?: ReactNode;
  groupRef: Ref<View>;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View ref={groupRef} collapsable={false} style={style} testID="sidebar-shortcuts">
      <View style={styles.row}>
        <ShortcutCells items={items} />
        {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start" },
  trailing: { flexShrink: 0 },
});
