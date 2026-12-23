import { useCallback, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useActionHandler, useActionRegistry, useActionScopeStore } from "@/actions";
import { toolbarSlot } from "@/components/ui/control-geometry";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  useDropdownMenuClose,
  type DropdownMenuTriggerProps,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRetainedPanelActive } from "@/components/retained-panel";

// Match the attachment + trigger; the shared menu owns anchoring, dismissal and mobile input.
const triggerStyle: DropdownMenuTriggerProps["style"] = ({ hovered, pressed, open }) => [
  styles.button,
  (hovered || pressed || open) && styles.buttonHovered,
];

export function UsageDetailsButton({
  label,
  tooltip,
  glyph,
  children,
}: {
  label: string;
  tooltip: string;
  glyph: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const active = useRetainedPanelActive();
  const handleOpenChange = useCallback((nextOpen: boolean) => setOpen(nextOpen), []);
  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <Tooltip delayDuration={0} enabledOnDesktop={active && !open} enabledOnMobile={false}>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger
            style={triggerStyle}
            accessibilityRole="button"
            accessibilityLabel={label}
            testID="context-window-meter"
          >
            {glyph}
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" align="center" offset={8}>
          <Text style={styles.tooltipText}>{tooltip}</Text>
        </TooltipContent>
      </Tooltip>
      {open ? <UsageDetailsPopup>{children}</UsageDetailsPopup> : null}
    </DropdownMenu>
  );
}

// Run only relative tab navigation beneath this menu, keeping the normal
// focus trap, Escape handling and shortcut restrictions for all other actions.
function UsageTabNavigation() {
  const actions = useActionRegistry();
  const scopes = useActionScopeStore();
  const close = useDropdownMenuClose();
  const menu = "paseo/menu";
  useActionHandler(
    ["paseo/workspace.tab.previous", "paseo/workspace.tab.next"],
    ({ actionId }) => {
      if (!actions.dispatch(actionId, { beneath: menu })) return { handled: false };
      close();
    },
    // Forwarding only makes sense inside the covering menu. Without it,
    // dispatching the same action could resolve to this handler again.
    { enabled: () => scopes.getActiveScopes().includes(menu) },
  );
  return null;
}

function UsageDetailsPopup({ children }: { children: ReactNode }) {
  return (
    <DropdownMenuContent
      side="top"
      align="center"
      offset={8}
      minWidth={220}
      maxWidth={360}
      maxHeight={480}
      scrollable
      testID="context-window-popup"
    >
      <View style={styles.content} testID="context-window-details">
        <UsageTabNavigation />
        {children}
      </View>
    </DropdownMenuContent>
  );
}
const styles = StyleSheet.create((theme) => ({
  button: {
    ...toolbarSlot(),
    flexShrink: 0,
    borderRadius: theme.borderRadius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonHovered: { backgroundColor: theme.colors.surface2 },
  tooltipText: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    lineHeight: theme.fontSize.sm * 1.4,
  },
  content: { padding: theme.spacing[3], gap: theme.spacing[3] },
}));
