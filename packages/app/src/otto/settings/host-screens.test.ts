import { describe, expect, it } from "vitest";
import { buildPluginSettingsRoute } from "@/plugins/settings/routes";
import {
  hostScreens,
  registeredHostScreens,
  screenForSection,
  sectionAvailable,
} from "./host-screens";
import type { HostFeatureName } from "@/runtime/host-features";

const contributions = [
  ["otto-brain", "brain", "brain"],
  ["otto-integrations", "connectors", "connectors"],
  ["otto-integrations", "atlassian", "workspaces"],
  ["otto-integrations", "bitbucket", "workspaces"],
  ["otto-artifacts", "artifacts", "workspaces"],
  ["otto-project-knowledge", "knowledge", "workspaces"],
  ["otto-schedules", "schedules", "workspaces"],
  ["otto-workflows", "workflows", "workspaces"],
  ["otto-speech", "speech", "agents"],
  ["otto-openai-compatible-provider", "connection", "providers"],
] as const;

describe("bundled Settings destinations", () => {
  it.each(contributions)(
    "routes %s / %s under %s and resolves the same screen on return",
    (pluginId, screenId, section) => {
      const route = buildPluginSettingsRoute("my host", pluginId, screenId, "row");
      const feature = section === "brain" || section === "connectors" ? undefined : screenId;
      expect(route).toEqual({
        pathname: "/settings/hosts/[serverId]/[hostSection]",
        params: {
          serverId: "my host",
          hostSection: section,
          setting: "row",
          ...(feature ? { feature } : {}),
        },
      });
      const entry = screenForSection(section, feature);
      expect(entry).toMatchObject({ pluginId, screenId });
      expect(
        [entry?.group, entry?.providerId, entry?.root, entry?.inline].filter(Boolean),
      ).toHaveLength(1);
    },
  );

  it("requires the chosen host's registration and capability and removes the destination again", () => {
    const flags = new Set<HostFeatureName>(["pluginSettings", "ottoBrain", "ottoAgentTeams"]);
    const plugin = { serverId: "a", id: "otto-brain", settingsScreens: [{ id: "brain" }] };
    const visible = () => registeredHostScreens("a", [plugin], flags);
    expect(hostScreens).toHaveLength(contributions.length);
    expect(sectionAvailable("brain", visible(), flags)).toBe(true);
    expect(registeredHostScreens("b", [plugin], flags)).toEqual([]);
    expect(registeredHostScreens("a", [], flags)).toEqual([]);
    flags.delete("ottoBrain");
    expect(sectionAvailable("brain", visible(), flags)).toBe(false);
    expect(sectionAvailable("teams", visible(), flags)).toBe(true);
    flags.delete("ottoAgentTeams");
    expect(sectionAvailable("teams", visible(), flags)).toBe(false);
  });

  it("leaves third-party screens and unknown screens under their installed plugin", () => {
    for (const [pluginId, screenId] of [
      ["other", "brain"],
      ["otto-integrations", "other"],
    ]) {
      expect(buildPluginSettingsRoute("a", pluginId, screenId)).toEqual({
        pathname: "/settings/hosts/[serverId]/plugins/[pluginId]/[screenId]",
        params: { serverId: "a", pluginId, screenId },
      });
    }
  });
});
