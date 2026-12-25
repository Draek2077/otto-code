import type { ReactNode, Ref } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { ShortcutCells } from "./shortcut-cells";

export function SidebarShortcutGrid({
  items,
  trailing,
  groupRef,
  style,
  testID = "sidebar-shortcuts",
}: {
  items: readonly { key: string; content: ReactNode }[];
  trailing?: ReactNode;
  groupRef: Ref<View>;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <View ref={groupRef} collapsable={false} style={style} testID={testID}>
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
