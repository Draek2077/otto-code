const fs = require("node:fs");
const path = require("node:path");
const pkg = require("./package.json");
const withAndroidAsyncStorageSize = require("./plugins/with-android-async-storage-size");
const withAndroidDisableViewPreallocation = require("./plugins/with-android-disable-view-preallocation");
const withAndroidIgnoreBoldText = require("./plugins/with-android-ignore-bold-text");
const withAndroidOptionalCamera = require("./plugins/with-android-optional-camera");
const withAndroidProfileable = require("./plugins/with-android-profileable");
const withAndroidSplashWindowBackground = require("./plugins/with-android-splash-window-background");
const withAndroidTransparentNavigationBar = require("./plugins/with-android-transparent-navigation-bar");
const withFdroidAutolinking = require("./plugins/with-fdroid-autolinking");
const withPasteInput = require("./plugins/with-paste-input");
const withAndroidScroll = require("./modules/paseo-scroll/app.plugin");
const withOttoSpeechBackground = require("./plugins/with-otto-speech-background"); // OTTO(speech)
const withAndroidDisplayMetrics = require("./modules/paseo-display-metrics/app.plugin");
const withAndroidSavedState = require("./modules/paseo-saved-state/app.plugin");
const { getAppConfigVersion } = require("./native-release-version");

function readTrimmedEnv(key) {
  const value = process.env[key];
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveSecretFile(params) {
  const fromEnv = readTrimmedEnv(params.envKey);
  if (fromEnv) {
    return fromEnv;
  }

  const fallbackAbsolutePath = path.resolve(__dirname, params.fallbackRelativePath);
  if (fs.existsSync(fallbackAbsolutePath)) {
    return params.fallbackRelativePath;
  }

  return undefined;
}

function resolveBuildProfile(isFdroidBuild) {
  if (isFdroidBuild) {
    return {
      androidPermissions: [
        "RECORD_AUDIO",
        "android.permission.RECORD_AUDIO",
        "android.permission.MODIFY_AUDIO_SETTINGS",
      ],
      cameraPlugins: [],
      fdroidPlugins: [withFdroidAutolinking],
      notificationPlugins: [],
    };
  }

  return {
    androidPermissions: [
      "RECORD_AUDIO",
      "android.permission.RECORD_AUDIO",
      "android.permission.MODIFY_AUDIO_SETTINGS",
      "CAMERA",
      "android.permission.CAMERA",
    ],
    cameraPlugins: [
      [
        "expo-camera",
        {
          cameraPermission: "Allow $(PRODUCT_NAME) to access your camera to scan pairing QR codes.",
        },
      ],
    ],
    fdroidPlugins: [],
    notificationPlugins: [
      [
        "expo-notifications",
        {
          icon: "./assets/images/notification-icon.png",
          color: "#20744A",
        },
      ],
    ],
  };
}

function resolveVariant(appVariant) {
  const variants = {
    production: {
      name: "Otto",
      packageId: "me.ottocode.mobile",
      googleServicesFile: resolveSecretFile({
        envKey: "GOOGLE_SERVICES_FILE_PROD",
        fallbackRelativePath: "./.secrets/google-services.prod.json",
      }),
      googleServiceInfoPlist: resolveSecretFile({
        envKey: "GOOGLE_SERVICE_INFO_PLIST_PROD",
        fallbackRelativePath: "./.secrets/GoogleService-Info.prod.plist",
      }),
    },
    development: {
      name: "Otto Debug",
      packageId: "me.ottocode.mobile.debug",
      googleServicesFile: resolveSecretFile({
        envKey: "GOOGLE_SERVICES_FILE_DEBUG",
        fallbackRelativePath: "./.secrets/google-services.debug.json",
      }),
      googleServiceInfoPlist: resolveSecretFile({
        envKey: "GOOGLE_SERVICE_INFO_PLIST_DEBUG",
        fallbackRelativePath: "./.secrets/GoogleService-Info.debug.plist",
      }),
    },
    // OTTO(identity): standalone QA installs must coexist with both Otto and the Metro client.
    "development-apk": {
      name: "Otto Development",
      packageId: "me.ottocode.mobile.development",
      scheme: "otto-development",
    },
  };

  return variants[appVariant] ?? variants.production;
}

module.exports = ({ config } = {}) => {
  const appVariant = process.env.APP_VARIANT ?? "production";
  const isFdroidBuild = process.env.PASEO_FDROID_BUILD === "1";
  const isWatchdogBuild = process.env.PASEO_WATCHDOG_BUILD === "1";
  const isProfileBuild = process.env.PASEO_PROFILE_BUILD === "1";
  // OTTO(release): keep both stores on the installed Otto identity and release channels.
  if (process.env.PASEO_IOS_NIGHTLY === "1" || process.env.PASEO_ANDROID_NIGHTLY === "1") {
    throw new Error("Otto mobile builds support Stable and Beta only.");
  }
  if (appVariant === "development-apk" && isFdroidBuild) {
    throw new Error("development-apk requires QR pairing. Unset PASEO_FDROID_BUILD.");
  }
  const buildProfile = resolveBuildProfile(isFdroidBuild);
  const variant = resolveVariant(appVariant);
  const appConfigVersion = getAppConfigVersion(config?.version ?? pkg.version);
  if (!appConfigVersion.native) {
    throw new Error("Otto mobile builds support Stable and Beta only.");
  }

  return {
    name: variant.name,
    slug: "otto-code-mobile",
    version: appConfigVersion.version,
    orientation: "default",
    icon: "./assets/images/icon.png",
    scheme: variant.scheme ?? "otto", // OTTO(identity)
    userInterfaceStyle: "automatic",
    newArchEnabled: true,
    ios: {
      icon: "./assets/images/icon.png", // OTTO(identity): retain the installed app icon.
      supportsTablet: true,
      infoPlist: {
        // OTTO(orientation): allow rotation on Android and keep iOS in portrait.
        UISupportedInterfaceOrientations: ["UIInterfaceOrientationPortrait"],
        "UISupportedInterfaceOrientations~ipad": ["UIInterfaceOrientationPortrait"],
        NSMicrophoneUsageDescription: "This app needs access to the microphone for voice commands.",
        ITSAppUsesNonExemptEncryption: false,
      },
      bundleIdentifier: variant.packageId,
      ...(variant.googleServiceInfoPlist
        ? { googleServicesFile: variant.googleServiceInfoPlist }
        : {}),
      ...(appConfigVersion.native?.iosBuildNumber
        ? { buildNumber: appConfigVersion.native.iosBuildNumber }
        : {}),
    },
    android: {
      adaptiveIcon: {
        backgroundColor: "#000000",
        foregroundImage: "./assets/images/android-icon-foreground.png",
      },
      edgeToEdgeEnabled: true,
      predictiveBackGestureEnabled: false,
      softwareKeyboardLayoutMode: "resize",
      // Allow HTTP connections for local network hosts (required for release builds)
      usesCleartextTraffic: true,
      permissions: buildProfile.androidPermissions,
      package: variant.packageId,
      ...(appConfigVersion.native?.androidVersionCode != null
        ? { versionCode: appConfigVersion.native.androidVersionCode }
        : {}),
      ...(variant.googleServicesFile ? { googleServicesFile: variant.googleServicesFile } : {}),
    },
    web: {
      output: "single",
      favicon: "./assets/images/favicon.png",
    },
    autolinking: {
      searchPaths: ["../../node_modules", "./node_modules"],
    },
    plugins: [
      "./modules/paseo-hardware-keyboard/app.plugin",
      "expo-router",
      // Keep exp+otto-code-mobile links with the local Metro client.
      ...(appVariant === "development-apk"
        ? [["expo-dev-client", { addGeneratedScheme: false }]]
        : []),
      withPasteInput,
      withAndroidScroll,
      withAndroidDisplayMetrics,
      withAndroidSavedState,
      withAndroidDisableViewPreallocation,
      withAndroidIgnoreBoldText,
      [withAndroidAsyncStorageSize, 64],
      ...buildProfile.cameraPlugins,
      withAndroidOptionalCamera,
      [
        "expo-splash-screen",
        {
          image: "./assets/images/splash-icon.png",
          imageWidth: 200,
          resizeMode: "contain",
          backgroundColor: "#ffffff",
          dark: {
            backgroundColor: "#000000",
          },
        },
      ],
      withAndroidSplashWindowBackground,
      withAndroidTransparentNavigationBar,
      ...buildProfile.notificationPlugins,
      "expo-audio",
      withOttoSpeechBackground, // OTTO(speech): playback only; never enable background recording.
      [
        "expo-gradle-jvmargs",
        {
          xmx: "4096m",
          maxMetaspace: "1024m",
        },
      ],
      [
        "expo-build-properties",
        {
          ios: { enableSceneSupport: true },
          android: {
            minSdkVersion: 29,
            kotlinVersion: "2.1.20",
            enableMinifyInReleaseBuilds: true,
            enableShrinkResourcesInReleaseBuilds: true,
            // Allow HTTP connections for local network hosts in release builds
            usesCleartextTraffic: true,
          },
        },
      ],
      ...buildProfile.fdroidPlugins,
      ...(isProfileBuild || isWatchdogBuild ? [withAndroidProfileable] : []),
    ],
    experiments: {
      typedRoutes: true,
      reactCompiler: true,
      autolinkingModuleResolution: true,
    },
    extra: {
      fdroidBuild: isFdroidBuild,
      profileBuild: isProfileBuild,
      watchdogBuild: isWatchdogBuild,
      diagnosticRevision: process.env.PASEO_DIAGNOSTIC_REVISION,
      diagnosticBuildTime: process.env.PASEO_DIAGNOSTIC_BUILD_TIME,
      router: {},
      eas: {
        projectId: "69eddb63-f77d-413a-b2b7-ed83e8e16759", // OTTO(identity): Otto EAS project
      },
    },
    owner: "otto-code",
  };
};
