# OTTO(identity): retain Paseo's packaging architecture with Otto app and launcher names.
{
  lib,
  stdenv,
  buildNpmPackage,
  nodejs_22,
  python3,
  makeWrapper,
  autoPatchelfHook,
  copyDesktopItems,
  makeDesktopItem,
  electron,
  libuv,
  chromium, # OTTO(browser-host): the private Linux daemon inherits the immutable runtime path.
  buildVersion,
  # Reuse the daemon's prebuilt npm-deps FOD. Same lockfile, same content —
  # without this, the desktop drv produces a separately-named store path
  # (`otto-desktop-<v>-npm-deps`) and refetches the entire registry. Override
  # the upstream hash via `paseo.override { npmDepsHash = "..."; }`.
  paseo,
}:
buildNpmPackage {
  pname = "otto-desktop";
  # OTTO(editor): reuse the daemon's immutable, portable sidecar payload.
  OTTO_DOTNET_PROBE_PAYLOAD = "${paseo.editorDotnetProbe}/lib/otto-dotnet-probe";
  version = (builtins.fromJSON (builtins.readFile ../package.json)).version;

  src = lib.cleanSourceWith {
    src = ./..;
    filter = path: type: let
      baseName = builtins.baseNameOf path;
      relPath = lib.removePrefix (toString ./..) path;
    in
      # Exclude mobile-only platform code (we only need the web/electron build)
      !(lib.hasPrefix "/packages/app/android" relPath)
      && !(lib.hasPrefix "/packages/app/ios" relPath)
      && !(lib.hasPrefix "/packages/react-native-enriched-markdown/android" relPath)
      && !(lib.hasPrefix "/packages/react-native-enriched-markdown/ios" relPath)
      # Website is unrelated to the desktop app
      && !(lib.hasPrefix "/packages/website" relPath)
      # Documentation, CI definitions and agent/editor configuration. None of
      # these reach the build, but every one of them is part of `src`, so a
      # docs-only or workflow-only commit currently invalidates the whole
      # desktop derivation and pays for a full Expo export to produce a
      # byte-identical result.
      && !(lib.hasPrefix "/docs" relPath)
      && !(lib.hasPrefix "/.github" relPath)
      && !(lib.hasPrefix "/.agents" relPath)
      && !(lib.hasPrefix "/.claude" relPath)
      && !(lib.hasPrefix "/.codex" relPath)
      && !(lib.hasPrefix "/docker" relPath)
      # Top-level prose only (README, CHANGELOG, AGENTS...). Deeper markdown is
      # not necessarily documentation: skills/*/SKILL.md is a runtime file the
      # installPhase copies into the output.
      && builtins.match "/[^/]+\\.md" relPath == null
      # Test fixtures and build artifacts
      && !(lib.hasPrefix "/packages/app/e2e" relPath)
      && !(lib.hasPrefix "/packages/cli/tests" relPath)
      && !(lib.hasPrefix "/packages/server/e2e" relPath)
      && !(lib.hasSuffix ".test.ts" baseName)
      && !(lib.hasSuffix ".test.tsx" baseName)
      && !(lib.hasSuffix ".test.mjs" baseName)
      && !(lib.hasSuffix ".spec.ts" baseName)
      && !(lib.hasSuffix ".e2e.test.ts" baseName)
      && baseName != "node_modules"
      && baseName != ".git"
      && baseName != ".paseo"
      && baseName != ".otto"
      && baseName != ".tmp"
      && baseName != ".DS_Store"
      && baseName != "release";
  };

  nodejs = nodejs_22;
  inherit (paseo) npmDeps;

  # Prevent onnxruntime-node's install script from running during automatic
  # npm rebuild. We manually rebuild only node-pty in buildPhase.
  npmRebuildFlags = ["--ignore-scripts"];

  nativeBuildInputs =
    [
      python3 # for node-gyp (node-pty)
    ]
    ++ lib.optionals stdenv.hostPlatform.isLinux [
      autoPatchelfHook
      makeWrapper
      copyDesktopItems
    ];

  buildInputs = lib.optionals stdenv.hostPlatform.isLinux [
    libuv
    stdenv.cc.cc.lib # libstdc++ for sherpa-onnx prebuilt binaries
  ];

  dontNpmBuild = true;

  env = {
    EXPO_NO_TELEMETRY = "1";
    # Expo's web build pulls in some pre-bundled assets; ensure it doesn't try
    # to phone home during the build.
    CI = "1";
    # Metro's worker runs out of heap transforming the generated
    # ws-outbound.aot.js validator (about 12 MB). Node's default heap limit is
    # 2 GB on machines with less than 15 GB of memory, such as GitHub's 7 GB
    # macOS runners, and 4 GB above that. 4096 MB is that 4 GB ceiling, so this
    # only raises the limit on smaller builders, like desktop-release.yml does.
    NODE_OPTIONS = "--max-old-space-size=4096";
  };

  buildPhase = ''
    runHook preBuild

    # npm ci runs with --ignore-scripts, so the root postinstall that applies
    # patches/ never runs. The web bundle imports modules those patches add
    # (lucide-react-native/context). The script spawns patch-package by name,
    # which only resolves with node_modules/.bin on PATH (npm run sets it).
    PATH="$PWD/node_modules/.bin:$PATH" node scripts/postinstall-patches.mjs

    # Native deps (terminal emulation; libuv-linked on Linux) in parallel with workspace builds
    npm rebuild node-pty &
    pty_pid=$!

    # Shared workspace deps (highlight + relay + protocol + client + plugin + expo-two-way-audio)
    npm run build:app-deps
    npm run build --workspace=@getpaseo/server
    npm run build --workspace=@getpaseo/cli
    npm run build:main --workspace=@getpaseo/desktop
    wait "$pty_pid"

    # Expo web export for the Electron renderer
    ( cd packages/app && PASEO_WEB_PLATFORM=electron npx expo export --platform web )

    ${lib.optionalString stdenv.hostPlatform.isDarwin ''
      # Let electron-builder create the native bundle layout (including helper
      # app names and bundle identifiers), but source Electron from nixpkgs
      # instead of downloading a release at build time. electron-builder edits
      # the copied helper plists, so stage a writable distribution rather than
      # pointing it directly at the read-only Nix store.
      electron_dist="$NIX_BUILD_TOP/electron-dist"
      mkdir -p "$electron_dist"
      cp -R ${electron}/Applications/Electron.app "$electron_dist/"
      chmod -R u+w "$electron_dist/Electron.app"
      (
        cd packages/desktop
        # The Nix output is not a distributable DMG, so leave it unsigned and
        # disable the hardened runtime that requires a matching signature.
        # Compiling the Icon Composer document needs Xcode, which the build
        # does not have, so use the prebuilt icns.
        CSC_IDENTITY_AUTO_DISCOVERY=false \
          npm exec --offline -- electron-builder \
            --config electron-builder.yml \
            --dir \
            --mac \
            --publish never \
            --config.electronDist="$electron_dist" \
            --config.buildVersion=${lib.escapeShellArg buildVersion} \
            --config.mac.identity=null \
            --config.mac.hardenedRuntime=false \
            --config.mac.notarize=false \
            --config.mac.icon=assets/icon.icns
      )
    ''}

    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    mkdir -p $out/bin

    ${lib.optionalString stdenv.hostPlatform.isLinux ''
      mkdir -p $out/share/otto-desktop

      # Materialize only the desktop and daemon runtime graphs. Copying the
      # complete monorepo used to ship every build-time dependency (including
      # Electron, Expo tooling, and cross-platform builder binaries), making the
      # desktop output larger than 2 GiB.
      PASEO_TRACE_DESKTOP=1 node scripts/trace-daemon.mjs > desktop-files.txt
      grep -v '^$' desktop-files.txt | tar --no-recursion -T - -cf - | tar -xf - -C "$out/share/otto-desktop"

      # Shell hooks invoke the retained CLI bin directly, without a system Node.
      patchShebangs --build "$out/share/otto-desktop"

      # Keep the same unpackaged monorepo layout expected by main.js.
      cp package.json $out/share/otto-desktop/
      mkdir -p $out/share/otto-desktop/packages/app
      cp -a packages/app/dist $out/share/otto-desktop/packages/app/
      # OTTO(wake-word): preserve the shared offline model in the immutable store.
      mkdir -p $out/share/otto-desktop/packages/expo-two-way-audio/models
      cp -a packages/expo-two-way-audio/models/wake-word $out/share/otto-desktop/packages/expo-two-way-audio/models/

      for runtime_path in \
        packages/desktop/dist/main.js \
        packages/desktop/dist/preload.js \
        packages/desktop/dist/features/browser-keyboard/guest-preload.js \
        packages/desktop/package.json; do
        if [ ! -e "$out/share/otto-desktop/$runtime_path" ]; then
          echo "desktop runtime trace omitted $runtime_path" >&2
          exit 1
        fi
      done

      if [ -e $out/share/otto-desktop/node_modules/electron ]; then
        echo "desktop runtime trace included npm Electron" >&2
        exit 1
      fi

      # Hicolor icon for desktop environments
      install -Dm644 packages/desktop/assets/icon.png \
        $out/share/icons/hicolor/512x512/apps/otto-desktop.png

      # Electron derives Wayland's toplevel app_id from the package name in the
      # app root it launches. Point it at a one-file app named "otto-desktop"
      # so shells can match the window to the desktop entry and hicolor icon.
      mkdir -p $out/share/otto-desktop/electron-app
      printf '%s\n' "{ \"name\": \"otto-desktop\", \"version\": \"$version\", \"main\": \"index.js\" }" \
        > $out/share/otto-desktop/electron-app/package.json
      printf '%s\n' 'require("../packages/desktop/dist/main.js");' \
        > $out/share/otto-desktop/electron-app/index.js

      # Chromium's setuid sandbox cannot live in the immutable Nix store.
      makeWrapper ${electron}/bin/electron $out/bin/otto-desktop \
        --add-flags "$out/share/otto-desktop/electron-app" \
        --add-flags "--no-sandbox" \
        --add-flags "--class=otto-desktop" \
        --set EXPO_DEV_URL "otto://app/" \
        --set CHROME_DESKTOP "otto-desktop.desktop" \
        --set OTTO_WAKE_WORD_MODEL_DIR "$out/share/otto-desktop/packages/expo-two-way-audio/models/wake-word" \
        --set-default OTTO_HOST_BROWSER_EXECUTABLE ${lib.getExe chromium}

      copyDesktopItems
    ''}

    ${lib.optionalString stdenv.hostPlatform.isDarwin ''
      app="$(find packages/desktop/release -maxdepth 3 -type d -name Otto.app -print -quit)"
      if [ -z "$app" ]; then
        echo "electron-builder did not produce Otto.app" >&2
        exit 1
      fi
      mkdir -p "$out/Applications"
      cp -R "$app" "$out/Applications/Otto.app"
      ln -s ../Applications/Otto.app/Contents/MacOS/Otto "$out/bin/otto-desktop"
    ''}

    runHook postInstall
  '';

  desktopItems = lib.optionals stdenv.hostPlatform.isLinux [
    (makeDesktopItem {
      name = "otto-desktop";
      desktopName = "Otto";
      genericName = "AI Coding Agents";
      comment = "Self-hosted daemon for AI coding agents";
      exec = "otto-desktop";
      icon = "otto-desktop";
      categories = ["Development"];
      startupWMClass = "otto-desktop";
    })
    # Hidden alias entry. Which of the two names Electron ends up publishing as
    # the Wayland app_id depends on the Electron version: 41 uses the app-root
    # package.json `name` ("otto-desktop"), 38 uses the runtime app name that
    # main.ts sets ("Otto"). Ship a NoDisplay entry for the second spelling so
    # the icon resolves either way without a duplicate launcher item.
    (makeDesktopItem {
      name = "Otto";
      desktopName = "Otto";
      genericName = "AI Coding Agents";
      comment = "Self-hosted daemon for AI coding agents";
      exec = "otto-desktop";
      icon = "otto-desktop";
      categories = [ "Development" ];
      startupWMClass = "Otto";
      noDisplay = true;
    })
  ];

  meta = {
    description = "Otto desktop app (Electron wrapper)";
    homepage = "https://github.com/Draek2077/otto-code";
    license = lib.licenses.agpl3Plus;
    mainProgram = "otto-desktop";
    platforms = lib.platforms.linux ++ lib.platforms.darwin;
  };
}
