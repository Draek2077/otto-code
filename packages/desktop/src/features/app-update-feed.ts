import type { AppReleaseChannel } from "./app-update-types.js";

import { OTTO_REPOSITORY_SLUG } from "@getpaseo/protocol/otto/identity"; // OTTO(identity)

const separator = OTTO_REPOSITORY_SLUG.indexOf("/");
const REPOSITORY = {
  owner: OTTO_REPOSITORY_SLUG.slice(0, separator),
  repo: OTTO_REPOSITORY_SLUG.slice(separator + 1),
} as const;

/**
 * Configures an electron-updater instance for `releaseChannel`.
 *
 * Stable reads the latest GitHub release (`allowPrerelease = false`), which
 * never includes prereleases. Beta also reads `v*-beta.*` GitHub
 * prereleases (`allowPrerelease = true`, `channel = "beta"`). Neither allows
 * a downgrade, so switching from Beta to Stable keeps the installed build
 * until a newer Stable ships.
 *
 * Applies properties in the required order: setting `channel` enables
 * downgrades inside electron-updater, so `allowDowngrade = false` must follow.
 */
export function configureAppUpdateFeed(
  updater: {
    setFeedURL(options: { provider: "github"; owner: string; repo: string }): void;
    allowPrerelease: boolean;
    channel: string | null;
    allowDowngrade: boolean;
  },
  releaseChannel: AppReleaseChannel,
): void {
  const isBeta = releaseChannel === "beta";
  updater.setFeedURL({ provider: "github", ...REPOSITORY });
  updater.allowPrerelease = isBeta;
  // Setting the channel allows downgrades, so turn them off afterwards.
  updater.channel = isBeta ? "beta" : "latest";
  updater.allowDowngrade = false;
}
