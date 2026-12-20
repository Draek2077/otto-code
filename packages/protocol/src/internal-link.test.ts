// OTTO(identity): validate the registered app scheme.
import { describe, expect, it } from "vitest";
import {
  buildInternalLink,
  buildInternalLinkRoute,
  isPaseoInternalLinkTarget,
  parseInternalLink,
  type PaseoInternalLinkTarget,
} from "./internal-link.js";

describe("internal Paseo links", () => {
  it("round-trips agent, workspace, and static top-level targets", () => {
    const cases: Array<{ target: PaseoInternalLinkTarget; link: string; route: string }> = [
      {
        target: { kind: "agent", serverId: "server/main", agentId: "agent 123" },
        link: "otto://h/server%2Fmain/agent/agent%20123",
        route: "/h/server%2Fmain/agent/agent%20123",
      },
      {
        target: { kind: "workspace", serverId: "srv-1", workspaceId: "ws-42" },
        link: "otto://h/srv-1/workspace/ws-42",
        route: "/h/srv-1/workspace/ws-42",
      },
      {
        target: { kind: "route", route: "/settings" },
        link: "otto://settings",
        route: "/settings",
      },
      {
        target: { kind: "route", route: "/settings/general" },
        link: "otto://settings/general",
        route: "/settings/general",
      },
      {
        target: { kind: "route", route: "/settings/notifications" },
        link: "otto://settings/notifications",
        route: "/settings/notifications",
      },
      {
        target: { kind: "route", route: "/sessions" },
        link: "otto://sessions",
        route: "/sessions",
      },
      {
        target: { kind: "route", route: "/schedules" },
        link: "otto://schedules",
        route: "/schedules",
      },
      {
        target: { kind: "route", route: "/open-project" },
        link: "otto://open-project",
        route: "/open-project",
      },
      {
        target: { kind: "route", route: "/new" },
        link: "otto://new",
        route: "/new",
      },
    ];

    for (const entry of cases) {
      expect(buildInternalLink(entry.target)).toBe(entry.link);
      expect(buildInternalLinkRoute(entry.target)).toBe(entry.route);
      expect(parseInternalLink(entry.link)).toEqual(entry.target);
      expect(isPaseoInternalLinkTarget(entry.target)).toBe(true);
    }
  });

  it("normalizes uppercase scheme, host, trailing slashes, and settings section casing", () => {
    expect(parseInternalLink("OTTO://SETTINGS/GENERAL/")).toEqual({
      kind: "route",
      route: "/settings/general",
    });
    expect(parseInternalLink("OTTO://SESSIONS/")).toEqual({
      kind: "route",
      route: "/sessions",
    });
    expect(parseInternalLink("OTTO://H/srv-1/agent/a-1")).toEqual({
      kind: "agent",
      serverId: "srv-1",
      agentId: "a-1",
    });
  });

  it("rejects Electron bundle origin, pairing links, query/hash mutations, and unknown routes", () => {
    const rejected = [
      "otto://app/",
      "otto://app/h/srv/agent/a1",
      "otto://app/settings",
      "otto://pair#offer=abc",
      "otto://pair#connect=abc",
      "otto://pair",
      "otto://h/srv/agent/a1?message=hello",
      "otto://h/srv/agent/a1#frag",
      "otto://h/srv/agent/a1/extra",
      "otto://h/srv/workspace/ws1?open=terminal:t1",
      "otto://h/srv/unknown/id",
      "otto://h/srv",
      "otto://settings/unknown-section",
      "otto://settings/general/extra",
      "otto://new?dir=/tmp",
      "otto://sessions/extra",
      "otto://unknown",
      "otto://user@settings",
      "otto://settings:8080",
      "https://h/srv/agent/a1",
      "otto://h/%E0%A4%A/agent/a1",
      "not-a-url",
    ];

    for (const candidate of rejected) {
      expect(parseInternalLink(candidate), `expected null for ${candidate}`).toBeNull();
    }
  });

  it("validates runtime target payloads with isPaseoInternalLinkTarget", () => {
    expect(isPaseoInternalLinkTarget(null)).toBe(false);
    expect(isPaseoInternalLinkTarget({})).toBe(false);
    expect(isPaseoInternalLinkTarget({ kind: "agent", serverId: "", agentId: "a" })).toBe(false);
    expect(isPaseoInternalLinkTarget({ kind: "workspace", serverId: "s", workspaceId: " " })).toBe(
      false,
    );
    expect(isPaseoInternalLinkTarget({ kind: "route", route: "/pair" })).toBe(false);
    expect(isPaseoInternalLinkTarget({ kind: "route", route: "/settings/evil" })).toBe(false);
  });
});
