// Allow the host's five-minute readiness check, reload teardown and the return trip.
const MODEL_LOAD_RPC_TIMEOUT_MS = 330_000;

export function brainRpcTimeoutMs(
  pluginId: string,
  method: string,
  input: unknown,
): number | undefined {
  if (pluginId !== "otto-brain" || !input || typeof input !== "object" || !("action" in input))
    return undefined;
  const { action } = input;
  if (method === "brain.action" && action === "load") return MODEL_LOAD_RPC_TIMEOUT_MS;
  if (
    method === "brain.tui.action" &&
    action &&
    typeof action === "object" &&
    "type" in action &&
    action.type === "model.load"
  )
    return MODEL_LOAD_RPC_TIMEOUT_MS;
  return undefined;
}
