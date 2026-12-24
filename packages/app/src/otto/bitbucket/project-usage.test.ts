import { expect, it } from "vitest";
import { projectUsesBitbucket } from "./project-usage";

const projectId = "current";
const bitbucket = "remote:bitbucket.org/team/repo";

it.each([
  ["git@bitbucket.org:team/repo.git", true],
  ["https://bitbucket.org/team/repo", true],
  ["ssh://git@altssh.bitbucket.org:443/team/repo.git", true],
  ["https://github.com/team/repo", false],
  ["https://bitbucket.org.example.net/team/repo", false],
  [null, false],
] as const)("uses the live remote %s even with a stale project identity", (remoteUrl, expected) => {
  expect(
    projectUsesBitbucket(projectId, expected ? null : bitbucket, [
      { projectId, gitRuntime: { remoteUrl } },
    ]),
  ).toBe(expected);
});

it("uses the resolved forge for aliases and ignores other projects on the host", () => {
  const alias = {
    projectId,
    forge: "bitbucket-cloud",
    gitRuntime: { remoteUrl: "git@work:team/repo" },
  };
  expect(projectUsesBitbucket(projectId, null, [alias])).toBe(true);
  expect(projectUsesBitbucket("other", null, [alias])).toBe(false);
});

it("only uses a known Bitbucket project key while the checkout is idle", () => {
  expect(projectUsesBitbucket(projectId, bitbucket, [{ projectId }])).toBe(true);
  expect(projectUsesBitbucket(projectId, "remote:altssh.bitbucket.org:443/team/repo", [])).toBe(
    true,
  );
  expect(projectUsesBitbucket(projectId, "local:/work/bitbucket.org/team", [])).toBe(false);
  expect(projectUsesBitbucket(projectId, "remote:github.com/bitbucket.org/repo", [])).toBe(false);
});
