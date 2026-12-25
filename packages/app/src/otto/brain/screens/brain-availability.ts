import type { BrainHostStatus } from "./contracts/host";

export interface BrainAvailabilityMessage {
  title: string;
  description: string;
}

export type BrainOverviewPhase = "running" | "starting" | "reconnecting" | "stopped" | "failed";

export function resolveBrainOverviewPhase(status: BrainHostStatus | null): BrainOverviewPhase {
  if (!status) return "stopped";
  if (status.state === "starting") return "starting";
  if (status.running) return "running";
  if (status.state === "unreachable" && status.localProcessRunning) return "reconnecting";
  if (status.state === "stopped") return "stopped";
  return status.state === "failed" || status.lastError ? "failed" : "stopped";
}

function errorDescription(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "The brain did not answer on this host.";
}

/**
 * Resolve the user-facing state for tabs that need the brain to answer.
 * Capability absence is meaningful only after the brain is known to be up.
 */
export function resolveBrainAvailability({
  isConnected,
  status,
  statusError,
  viewingLogs = false,
}: {
  isConnected: boolean;
  status: BrainHostStatus | null;
  statusError?: unknown;
  viewingLogs?: boolean;
}): BrainAvailabilityMessage | null {
  if (!isConnected) {
    return {
      title: "This host is not connected",
      description:
        "Otto cannot reach this host's daemon, so the brain is unavailable. Start the daemon on that machine and try again.",
    };
  }

  if (statusError) {
    return {
      title: "The brain is unavailable",
      description: errorDescription(statusError),
    };
  }

  if (!status || status.running) return null;

  // The daemon still holds this instance's log history. Replacing the tab
  // with an alert releases its subscription and discards the reader's place.
  if (
    viewingLogs &&
    status.capabilities.logs &&
    (status.state === "unreachable" || status.state === "starting")
  )
    return null;

  if (status.lastError) {
    return {
      title: "The brain is unavailable",
      description: status.lastError,
    };
  }

  if (status.state === "stopped") {
    return {
      title: "The brain is stopped",
      description: "Start the brain on this host to use this tab.",
    };
  }

  if (status.state === "failed") {
    return {
      title: "The brain failed to start",
      description: "The brain did not start on this host. Check the Brain Overview for details.",
    };
  }

  if (status.state === "starting") return null;

  return {
    title: "The brain is unavailable",
    description: "The brain is not running on this host.",
  };
}

export function resolveBrainOverviewError({
  isConnected,
  error,
  phase,
  lastError,
}: {
  isConnected: boolean;
  error: unknown;
  phase: BrainOverviewPhase;
  lastError: string | null | undefined;
}): BrainAvailabilityMessage | null {
  if (!isConnected) {
    return {
      title: "This host is not connected",
      description: "Otto cannot reach this host's daemon, so the brain status is unavailable.",
    };
  }
  if (error) {
    return {
      title: "Brain status is unavailable",
      description: error instanceof Error ? error.message : String(error),
    };
  }
  if (phase === "failed") {
    return {
      title: "The brain stopped",
      description: lastError ?? "The brain did not answer on this host.",
    };
  }
  return null;
}
