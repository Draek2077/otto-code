import { expect, it } from "vitest";
import { createBitbucketCloneInitializer } from "./clone";
import { selectAddProjectTab, setAddProjectQuery } from "@/add-project-flow/model";
import { buildManualGithubRepositoryChoices } from "@/add-project-flow/options";
import type { AddProjectHost } from "@/add-project-flow/model";
const host: AddProjectHost = {
  serverId: "host",
  label: "Host",
  online: true,
  canAddProject: true,
  canBrowse: true,
  canCloneGithubRepositories: true,
  canSearchGithubRepositories: false,
  canCreateDirectory: true,
};
const repository = {
  id: "work/report",
  nameWithOwner: "work/report",
  cloneUrl: "git@bitbucket.org:work/report.git",
  description: null,
  updatedAt: null,
};
it("prefills the canonical clone tab with the complete Bitbucket remote", () => {
  const flow = createBitbucketCloneInitializer("host", repository).open([host]);
  expect(flow).toMatchObject({
    tab: "clone",
    hostId: "host",
    clone: { query: repository.cloneUrl },
  });
  expect(buildManualGithubRepositoryChoices(flow.clone.query)[0]?.cloneUrl).toBe(
    repository.cloneUrl,
  );
});
it("never silently transfers a requested remote to another host", () => {
  const model = createBitbucketCloneInitializer("missing", repository);
  expect(model.apply(model.open([]), [host]).hostId).toBe("missing");
});
it("keeps edited text and the user's selected tab through a late host update", () => {
  const model = createBitbucketCloneInitializer("host", repository);
  const ready = model.apply(model.open([]), [host]);
  const edited = setAddProjectQuery(ready, "my edit");
  const current = selectAddProjectTab(edited, "existing");
  expect(model.apply(current, [host])).toMatchObject({
    tab: "existing",
    clone: { query: "my edit" },
  });
});
