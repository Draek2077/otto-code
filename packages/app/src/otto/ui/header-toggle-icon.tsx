import { View } from "react-native";
import Slash from "lucide-react-native/icons/slash";
import type { LucideIcon } from "lucide-react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";

const enabled = (theme: Theme) => ({ color: theme.colors.statusSuccess });
const disabled = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const Glyph = withUnistyles(function Glyph({
  icon: Icon,
  color,
}: {
  icon: LucideIcon;
  color: string;
}) {
  return <Icon size={16} color={color} strokeWidth={1.5} />;
});
const Strike = withUnistyles(Slash);

export function HeaderToggleIcon({ icon, active }: { icon: LucideIcon; active: boolean }) {
  return (
    <View
      style={styles.icon}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Glyph icon={icon} uniProps={active ? enabled : disabled} />
      {!active ? (
        <Strike size={18} strokeWidth={1.5} style={styles.strike} uniProps={disabled} />
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  icon: { width: 16, height: 16, alignItems: "center", justifyContent: "center" },
  strike: { position: "absolute" },
});
