import { randomUUID } from "node:crypto";
import { readDaemonInstance, resolvePaseoHome } from "@getpaseo/server/daemon-files";
import { createLeanHostClient, parseHostTarget } from "@getpaseo/client/node/lean";

/** A retained desktop daemon has no shutdown event. Only contact the existing
 * supervisor's private socket, never a selected remote host or a CLI daemon. */
export async function stopRetainedDesktopBrain(): Promise<void> {
  const instance = await readDaemonInstance(resolvePaseoHome(process.env));
  if (!instance?.desktopManaged || !instance.ownerEndpoint) return;
  const target = parseHostTarget(instance.ownerEndpoint);
  if (target.kind !== "socket" || !target.socketPath) return;
  const client = createLeanHostClient(instance.ownerEndpoint, {
    clientId: "otto-desktop-quit-" + randomUUID(),
    clientType: "cli",
    connectTimeoutMs: 1500,
    reconnect: { enabled: false },
  });
  try {
    await client.connect();
    const result = await client.invokePluginRpc("otto-brain", "brain.desktop.quit", {}, 9500);
    if (!result || typeof result !== "object" || !("ok" in result) || result.ok !== true)
      throw new Error("The desktop daemon did not acknowledge Brain shutdown");
  } finally {
    await client.close();
  }
}
