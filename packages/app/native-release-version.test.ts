// OTTO(release): the version helpers also recognize upstream metadata, while Otto builds
// keep one production identity and accept only Stable and Beta.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const easConfig = require("./eas.json");
const loadAppConfig = require("./app.config");
const {
  FDROID_ABI_VERSION_CODE_SUFFIXES,
  NIGHTLY_IOS_APP_VERSION,
  getAppConfigVersion,
  getFdroidVersionCodes,
  getNativeReleaseVersion,
  getNightlyNativeBuildNumber,
} = require("./native-release-version");

const MANAGED_ENV_KEYS = [
  "APP_VARIANT",
  "PASEO_FDROID_BUILD",
  "PASEO_IOS_NIGHTLY",
  "PASEO_ANDROID_NIGHTLY",
  "PASEO_NIGHTLY_VERSION",
  "PASEO_NIGHTLY_COMMIT",
  "GOOGLE_SERVICES_FILE_PROD",
  "GOOGLE_SERVICES_FILE_NIGHTLY",
] as const;

const originalEnv = Object.fromEntries(MANAGED_ENV_KEYS.map((key) => [key, process.env[key]]));

function withEnv(
  overrides: Partial<Record<(typeof MANAGED_ENV_KEYS)[number], string | undefined>>,
) {
  for (const key of MANAGED_ENV_KEYS) {
    if (!(key in overrides)) {
      continue;
    }
    const value = overrides[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

afterEach(() => {
  for (const key of MANAGED_ENV_KEYS) {
    const value = originalEnv[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("native release version", () => {
  it("reserves the final iOS build slot for a stable release", () => {
    expect(getNativeReleaseVersion("0.2.6")).toEqual({
      appVersion: "0.2.6",
      androidVersionCode: 2006,
      iosBuildNumber: "2006999",
    });
  });

  it("gives each beta a unique iOS build slot under the stable app version", () => {
    expect(getNativeReleaseVersion("0.2.6-beta.2")).toEqual({
      appVersion: "0.2.6",
      androidVersionCode: 2006,
      iosBuildNumber: "2006002",
    });
  });

  it("rejects beta numbers that consume the stable iOS build slot", () => {
    expect(() => getNativeReleaseVersion("0.2.6-beta.999")).toThrow(
      "iOS beta number must be between 1 and 998",
    );
  });

  it("derives one F-Droid version code per published ABI", () => {
    expect(FDROID_ABI_VERSION_CODE_SUFFIXES).toEqual({
      "armeabi-v7a": 1,
      "arm64-v8a": 2,
      x86: 3,
      x86_64: 4,
    });
    expect(getFdroidVersionCodes("0.5.0")).toEqual([
      { abi: "armeabi-v7a", versionCode: 50001 },
      { abi: "arm64-v8a", versionCode: 50002 },
      { abi: "x86", versionCode: 50003 },
      { abi: "x86_64", versionCode: 50004 },
    ]);
  });

  it("gives Stable and Beta app configs their native build numbers", () => {
    expect(getAppConfigVersion("0.2.6")).toEqual({
      version: "0.2.6",
      native: { appVersion: "0.2.6", androidVersionCode: 2006, iosBuildNumber: "2006999" },
    });
    expect(getAppConfigVersion("0.2.6-beta.2")).toEqual({
      version: "0.2.6",
      native: { appVersion: "0.2.6", androidVersionCode: 2006, iosBuildNumber: "2006002" },
    });
  });

  it("names a Nightly app config by its own version and takes no native build number", () => {
    expect(getAppConfigVersion("0.21.4-nightly.20261214.1")).toEqual({
      version: "0.21.4-nightly.20261214.1",
      native: null,
    });
  });

  it("still rejects versions that are neither Stable, Beta nor Nightly", () => {
    expect(() => getAppConfigVersion("0.21.4-nightly.1")).toThrow(
      "Cannot derive native release version from unsupported version",
    );
    expect(() => getAppConfigVersion("0.21.4-nightly.20261214.0")).toThrow(
      "Cannot derive native release version from unsupported version",
    );
    expect(() => getNativeReleaseVersion("0.21.4-nightly.20261214.1")).toThrow(
      "Cannot derive native release version from unsupported version",
    );
  });

  it("reserves minor version 999 for iOS Nightly builds", () => {
    expect(NIGHTLY_IOS_APP_VERSION).toBe("0.999.0");
    expect(() => getNativeReleaseVersion("0.999.0")).toThrow(/999.*reserved/i);
    expect(() => getNativeReleaseVersion("0.999.1-beta.1")).toThrow(/999.*reserved/i);
    expect(() => getNativeReleaseVersion("1.999.0")).toThrow(/999.*reserved/i);
    expect(getNativeReleaseVersion("0.998.999")).toEqual({
      appVersion: "0.998.999",
      androidVersionCode: 998999,
      iosBuildNumber: "998999999",
    });
  });

  it("derives deterministic YYYYMMDDNN Nightly native build numbers and rejects N > 99", () => {
    expect(getNightlyNativeBuildNumber("0.21.4-nightly.20261214.1")).toBe(2026121401);
    expect(getNightlyNativeBuildNumber("0.21.4-nightly.20261214.99")).toBe(2026121499);
    expect(() => getNightlyNativeBuildNumber("0.21.4-nightly.20261214.100")).toThrow(
      /between 1 and 99/i,
    );
    expect(() => getNightlyNativeBuildNumber("0.21.4")).toThrow(/unsupported version/i);
  });

  it("keeps the 0.9.35 production identity, scheme and monotonic native versions on upgrade", () => {
    withEnv({ APP_VARIANT: "production" });
    const previous = loadAppConfig({ config: { version: "0.9.35" } });
    const stable = loadAppConfig({ config: { version: "0.10.0" } });
    const beta = loadAppConfig({ config: { version: "0.10.0-beta.2" } });
    for (const config of [previous, stable, beta]) {
      expect(config.name).toBe("Otto");
      expect(config.scheme).toBe("otto");
      expect(config.ios.bundleIdentifier).toBe("me.ottocode.mobile");
      expect(config.android.package).toBe("me.ottocode.mobile");
      expect(config.extra.nightlyVersion).toBeUndefined();
      expect(config.extra.nightlyCommit).toBeUndefined();
    }
    expect(stable.version).toBe("0.10.0");
    expect(stable.ios.buildNumber).toBe("10000999");
    expect(stable.android.versionCode).toBe(10000);
    expect(beta.version).toBe("0.10.0");
    expect(beta.ios.buildNumber).toBe("10000002");
    expect(beta.android.versionCode).toBe(10000);
    expect(stable.android.versionCode).toBeGreaterThan(previous.android.versionCode);
    expect(Number(beta.ios.buildNumber)).toBeGreaterThan(Number(previous.ios.buildNumber));
    expect(Number(stable.ios.buildNumber)).toBeGreaterThan(Number(beta.ios.buildNumber));
    for (const path of ["fastlane/Appfile", "fastlane/Fastfile"]) {
      expect(readFileSync(resolve(__dirname, path), "utf8")).toContain(
        '"' + stable.ios.bundleIdentifier + '"',
      );
    }
  });

  it("keeps the development install separate from user data", () => {
    withEnv({ APP_VARIANT: "development" });
    const config = loadAppConfig({ config: { version: "0.10.0" } });
    expect(config.name).toBe("Otto Debug");
    expect(config.ios.bundleIdentifier).toBe("me.ottocode.mobile.debug");
    expect(config.android.package).toBe("me.ottocode.mobile.debug");
  });

  it.each(["PASEO_IOS_NIGHTLY", "PASEO_ANDROID_NIGHTLY"] as const)(
    "refuses the upstream %s mobile release flag",
    (flag) => {
      withEnv({ [flag]: "1", PASEO_NIGHTLY_VERSION: "0.21.4-nightly.20261214.1" });
      expect(() => loadAppConfig({ config: { version: "0.10.0" } })).toThrow(
        /Stable and Beta only/,
      );
    },
  );

  it("refuses an upstream nightly version even without a mobile flag", () => {
    expect(() => loadAppConfig({ config: { version: "0.21.4-nightly.20261214.1" } })).toThrow(
      /Stable and Beta only/,
    );
  });

  it("keeps F-Droid build config untouched", () => {
    withEnv({ APP_VARIANT: "production", PASEO_FDROID_BUILD: "1" });
    const fdroid = loadAppConfig({ config: { version: "0.21.4" } });
    expect(fdroid.version).toBe("0.21.4");
    expect(fdroid.android.package).toBe("me.ottocode.mobile");
    expect(fdroid.android.versionCode).toBe(21004);
    expect(fdroid.extra.fdroidBuild).toBe(true);
  });

  it("reserves tagged betas for TestFlight and keeps Store submissions on the production workflow", () => {
    expect(easConfig.cli.appVersionSource).toBe("local");
    expect(easConfig.build.production.ios).toMatchObject({ autoIncrement: "buildNumber" });
    expect(easConfig.build.production.android.autoIncrement).toBe("versionCode");
    expect(easConfig.build["nightly-ios"]).toBeUndefined();
    expect(easConfig.build["nightly-apk"]).toBeUndefined();
    const beta = readFileSync(resolve(__dirname, ".eas/workflows/release-ios-beta.yml"), "utf8");
    expect(beta).toContain('"v*-beta.*"');
    expect(beta).toContain("type: testflight");
    expect(beta).not.toMatch(/type: submit|submit_review|platform: android/);
    const stable = readFileSync(resolve(__dirname, ".eas/workflows/release-mobile.yml"), "utf8");
    expect(stable).toContain('"!v*-beta.*"');
    expect(stable).toContain('"!v*-nightly.*"');
    expect(stable).toContain('REPLACE_IN_REVIEW="false"');
    expect(stable).not.toContain("upload_screenshots");
  });
});
