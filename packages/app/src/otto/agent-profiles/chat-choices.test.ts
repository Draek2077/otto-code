import { describe, expect, it } from "vitest";
import { chatterChoices, defaultChatter } from "./chat-choices";
import { currentChatProfile } from "./current-chat-profile";
const roster = ["Amy", "Bo", "Cy"].map((name, i) => ({
  id: name,
  name,
  provider: "mock",
  roles: i === 2 ? ["writer"] : ["chatter"],
}));
describe("chat Profile choices", () => {
  it("keeps the live chat snapshot separate from another Team's profile choices", () => {
    const picker = {
      target: "agent" as const,
      currentName: "Aster",
      rows: [
        {
          id: "b",
          name: "Birch",
          provider: "mock",
          modelId: "m",
          icon: "",
          color: "",
          summary: "",
        },
      ],
      applyProfile: () => undefined,
    };
    expect(currentChatProfile(picker)).toBe("Aster");
    expect(currentChatProfile({ ...picker, rows: [] })).toBe("Aster");
    expect(currentChatProfile({ ...picker, currentName: undefined })).toBeUndefined();
    expect(currentChatProfile({ ...picker, target: "draft" })).toBeUndefined();
  });
  it("uses Team member order before the last explicit choice", () => {
    const team = { id: "t", name: "T", memberIds: ["Cy", "Bo", "Amy"] };
    expect(defaultChatter(team, roster, "Amy")?.id).toBe("Bo");
    expect(chatterChoices(team, roster).choices.map((p) => p.id)).toEqual(["Bo", "Amy"]);
  });
  it("uses the host's remembered eligible Chatter when a Team has no available holder", () => {
    const team = { id: "t", name: "T", memberIds: ["absent", "Cy"] };
    expect(defaultChatter(team, roster, "Bo")?.id).toBe("Bo");
    expect(defaultChatter(undefined, roster, "absent")?.id).toBe("Amy");
    expect(defaultChatter(team, roster.slice(2))).toBeUndefined();
  });
});
