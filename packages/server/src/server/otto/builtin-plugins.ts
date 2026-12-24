import { activityPluginId } from "@getpaseo/protocol/otto/activity";
export { ottoBuiltinPlugins } from "./builtin-plugin-ids.js";

/** Essential daemon routes are reserved identities, without a plugin module/worker to load. */
const ottoHostRpcIds = ["otto-workspace-git", "otto-observed-subagents", activityPluginId] as const;
export function withOttoHostRpcIds(pluginIds: ReadonlySet<string>): ReadonlySet<string> {
  return new Set([...pluginIds, ...ottoHostRpcIds]);
}
