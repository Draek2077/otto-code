import type { ReactNode } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useSettingsRowLayout } from "@/components/settings/row-density";

export function BitbucketActions({ children, row }: { children: ReactNode; row?: boolean }) {
  const layout = useSettingsRowLayout();
  return <View style={row ? [layout.row, styles.actions] : styles.actions}>{children}</View>;
}

const styles = StyleSheet.create((theme) => ({
  actions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: theme.spacing[2],
  },
}));
