import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import type { AgentProfilePicker } from "@/agent-profiles";

export const CURRENT_PROFILE_HEIGHT = 28;

// The chat keeps its snapshot even if a different Team supplies the picker's choices.
export function currentChatProfile(picker: AgentProfilePicker | null) {
  return picker?.target === "agent" ? picker.currentName : undefined;
}

export function CurrentChatProfile({ name }: { name: string }) {
  return (
    <View style={styles.line}>
      <Text style={styles.label} numberOfLines={1} testID="current-chat-profile">
        Current profile · <Text style={styles.name}>{name}</Text>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  line: {
    height: CURRENT_PROFILE_HEIGHT,
    flexShrink: 0,
    justifyContent: "center",
    paddingHorizontal: theme.spacing[3],
  },
  label: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  name: { color: theme.colors.foreground, fontWeight: theme.fontWeight.medium },
}));
