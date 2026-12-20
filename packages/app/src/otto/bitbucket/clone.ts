import {
  openAddProjectFlow,
  applyAvailableAddProjectHosts,
  type AddProjectFlowState,
  type AddProjectHost,
  type GithubRepositoryChoice,
} from "@/add-project-flow/model";

/** Keep a requested remote on its chosen host. A refresh must never re-seed a user's draft. */
export function createBitbucketCloneInitializer(
  preferredHostId?: string,
  repository?: GithubRepositoryChoice,
) {
  const cloneRequest = preferredHostId && repository ? { preferredHostId, repository } : null;
  return {
    open(hosts: AddProjectHost[]): AddProjectFlowState {
      const state = openAddProjectFlow({ hosts, preferredHostId });
      if (!cloneRequest) return state;
      return {
        ...state,
        hostId: cloneRequest.preferredHostId,
        tab: "clone",
        clone: { ...state.clone, query: cloneRequest.repository.cloneUrl },
      };
    },
    apply(current: AddProjectFlowState, hosts: AddProjectHost[]): AddProjectFlowState {
      if (cloneRequest && current.hostId === cloneRequest.preferredHostId) {
        // A late or disconnected host has no available actions. Preserve the draft until it
        // returns or the user explicitly picks another host in the native host picker.
        return { ...current, hosts };
      }
      return applyAvailableAddProjectHosts(current, hosts);
    },
  };
}
