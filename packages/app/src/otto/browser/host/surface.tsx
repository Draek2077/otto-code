import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { Button } from "@/components/ui/button";
import { getIsElectron } from "@/constants/platform";
import { useBrowserStore } from "@/desktop/browser/store";
import { useHostRuntimeIsConnected } from "@/runtime/host-runtime";
import { isHttpUrl } from "@/utils/http-url";
import { useOpenHostBrowser } from "./open-menu-item";
import { useHostBrowserBinding } from "./ownership";
import { HostBrowserPane } from "./pane";
import { styles } from "./styles";
export function BrowserSurface(props: {
  browserId: string;
  serverId: string;
  workspaceId: string;
  cwd: string | null;
  isInteractive: boolean;
  onFocusPane(): void;
  children: ReactNode;
}) {
  const binding = useHostBrowserBinding(props.browserId);
  if (binding.phase === "loading")
    return (
      <View style={styles.message}>
        <Text style={styles.text}>Loading browser…</Text>
      </View>
    );
  if (binding.phase === "error")
    return (
      <View style={styles.message}>
        <Text style={styles.text}>{binding.message}</Text>
      </View>
    );
  if (!binding.value) {
    return getIsElectron() ? props.children : <DesktopTabOnRemoteClient {...props} />;
  }
  if (binding.value.hostId !== props.serverId || binding.value.workspaceId !== props.workspaceId)
    return (
      <View style={styles.message}>
        <Text style={styles.text}>This browser belongs to another host or workspace.</Text>
      </View>
    );
  return <HostBrowserPane {...props} />;
}

/** Keep the desktop tab intact. Only send its address to the host on an explicit press. */
function DesktopTabOnRemoteClient({
  browserId,
  serverId,
  workspaceId,
}: {
  browserId: string;
  serverId: string;
  workspaceId: string;
}) {
  const connected = useHostRuntimeIsConnected(serverId);
  const saved = useBrowserStore((state) => state.browsersById[browserId]?.url);
  const address = saved && isHttpUrl(saved) ? saved : undefined;
  const { available, open, busy } = useOpenHostBrowser(serverId, workspaceId, address);
  if (!connected || !available) {
    return (
      <View style={styles.message}>
        <Text style={styles.text}>
          {connected
            ? "Update Otto on this host to use Host Browser."
            : "Reconnect to this workspace’s host to use Host Browser."}
        </Text>
      </View>
    );
  }
  const label = address ? "Open in Host Browser" : "New browser on host";
  return (
    <View style={styles.message}>
      <Text style={styles.text}>This tab runs on your desktop.</Text>
      {address ? (
        <Text style={styles.text} numberOfLines={1} ellipsizeMode="middle">
          {address}
        </Text>
      ) : null}
      <Button variant="outline" onPress={open} disabled={busy}>
        {busy ? "Opening…" : label}
      </Button>
    </View>
  );
}
