import { useCallback, useState } from "react";
import { View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { KanbanStatus } from "@getpaseo/plugin/client/otto-kanban";
import { getCapabilities } from "../shared/rpc.js";
import { useRead } from "./use-read.js";
import { ProjectScreen, type KanbanScreenProps } from "./project-screen.js";
// PluginSurfaceScreen already owns HostFilter and the selected host. Never add
// another host inventory, client, fallback host, or global board selection here.
const pageStyle = { flex: 1, minHeight: 0, minWidth: 0 } as const;
export function KanbanScreen(props: KanbanScreenProps) {
  return (
    <View style={pageStyle} testID="kanban-page-content">
      <KanbanContent {...props} />
    </View>
  );
}
function KanbanContent(props: KanbanScreenProps) {
  // COMPAT(ottoKanban): added in v0.10.0; remove gate after 2027-04-24 when the host floor is v0.10.0.
  const read = useRpc(getCapabilities);
  const [retry, setRetry] = useState(0);
  const retryCapability = useCallback(() => setRetry((value) => value + 1), []);
  const load = useCallback(() => read({ hostId: props.host.id }), [read, props.host.id]);
  const capability = useRead({
    key: `${props.host.id}/${retry}`,
    enabled: true,
    load,
    errorMessage: "Kanban needs a compatible integration on the selected host.",
  });
  if (capability.status === "loading") return <KanbanStatus />;
  if (capability.status === "error")
    return <KanbanStatus error={capability.message} retry={retryCapability} />;
  const result = capability.value;
  if (!result.ok) return <KanbanStatus error={result.error.message} retry={retryCapability} />;
  if (result.value.hostId !== props.host.id || !result.value.read)
    return <KanbanStatus error="Kanban board reading is unavailable on this host." />;
  if (!result.value.providers.some((provider) => provider.id === "github" && provider.mutate))
    return <KanbanStatus error="Update the host to use Kanban." />;
  // COMPAT(ottoKanbanObservation): added in v0.10.0; remove gate after 2027-04-25.
  if (!result.value.observe) return <KanbanStatus error="Update the host to use Kanban." />;
  if (props.active === undefined) return <KanbanStatus error="Update Otto to use Kanban." />;
  return <ProjectScreen {...props} />;
}
