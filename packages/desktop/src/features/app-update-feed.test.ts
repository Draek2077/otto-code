// OTTO(release-channel): exercise electron-updater against a local fixture for
// the Otto GitHub release feed and its Stable and Beta asset names.
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import {
  type ClientRequest,
  createServer,
  type IncomingMessage,
  type RequestOptions,
  request as httpRequest,
} from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import {
  configureRequestOptions,
  configureRequestUrl,
  type DownloadOptions,
  HttpError,
  HttpExecutor,
} from "builder-util-runtime";
import { AppImageUpdater, AppUpdater } from "electron-updater";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { configureAppUpdateFeed } from "./app-update-feed";
import type { AppReleaseChannel } from "./app-update-types";

const RELEASES_PATH = "/Draek2077/otto-code/releases";
// GitHub's releases.atom lists this many of the newest releases and tags.
const ATOM_FEED_SIZE = 10;

interface FakeRelease {
  tag: string;
  prerelease: boolean;
  assets: Map<string, string>;
}

function manifest(version: string, fileName = `Otto-${version}-arm64.zip`): string {
  return [
    `version: ${version}`,
    "files:",
    `  - url: ${fileName}`,
    "    sha512: c2hh",
    "    size: 1",
    `path: ${fileName}`,
    "sha512: c2hh",
    "releaseDate: '2026-12-14T05:00:00.000Z'",
    "",
  ].join("\n");
}

class FakeGitHub {
  private readonly releases: FakeRelease[] = [];

  publishStable(version: string): void {
    this.releases.push({
      tag: `v${version}`,
      prerelease: false,
      assets: new Map([
        ["latest-mac.yml", manifest(version, `Otto-${version}-arm64.zip`)],
        ["latest-linux.yml", manifest(version, "Otto-x86_64.AppImage")],
        ["latest.yml", manifest(version, `Otto-Setup-${version}.exe`)],
      ]),
    });
  }

  publishBeta(version: string): void {
    const assets = new Map([
      ["beta-mac.yml", manifest(version, `Otto-${version}-arm64.zip`)],
      ["beta-linux.yml", manifest(version, "Otto-x86_64.AppImage")],
      ["beta.yml", manifest(version, `Otto-Setup-${version}.exe`)],
    ]);
    this.releases.push({ tag: `v${version}`, prerelease: true, assets });
  }

  respond(url: URL): string {
    if (url.hostname !== "github.com") {
      throw new HttpError(404, `Unexpected host ${url.hostname}`);
    }
    if (url.pathname === `${RELEASES_PATH}.atom`) {
      return this.atomFeed();
    }
    if (url.pathname === `${RELEASES_PATH}/latest`) {
      const latest = this.releases.findLast((release) => !release.prerelease);
      return JSON.stringify({ tag_name: latest?.tag ?? null });
    }
    const download = new RegExp(`^${RELEASES_PATH}/download/([^/]+)/([^/]+)$`).exec(url.pathname);
    const asset = download
      ? this.releases.find((release) => release.tag === download[1])?.assets.get(download[2])
      : undefined;
    if (asset === undefined) {
      throw new HttpError(404, `Not Found: ${url.pathname}`);
    }
    return asset;
  }

  private atomFeed(): string {
    const entries = this.releases
      .slice(-ATOM_FEED_SIZE)
      .toReversed()
      .map(
        (release) =>
          `<entry><title>${release.tag}</title>` +
          `<link rel="alternate" type="text/html" href="https://github.com${RELEASES_PATH}/tag/${release.tag}"/>` +
          "<content>No content.</content></entry>",
      );
    return `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">${entries.join("")}</feed>`;
  }
}

class LoopbackHttpExecutor extends HttpExecutor<ClientRequest> {
  createRequest(
    options: RequestOptions,
    callback: (response: IncomingMessage) => void,
  ): ClientRequest {
    return httpRequest(options, callback);
  }

  async download(url: URL, destination: string, options: DownloadOptions): Promise<string> {
    return options.cancellationToken.createPromise((resolve, reject, onCancel) => {
      const requestOptions: RequestOptions = {
        headers: options.headers || undefined,
      };
      configureRequestUrl(url, requestOptions);
      configureRequestOptions(requestOptions);
      this.doDownload(
        requestOptions,
        {
          destination,
          options,
          onCancel,
          callback: (error: Error | null) => {
            if (error == null) {
              resolve(destination);
            } else {
              reject(error);
            }
          },
          responseHandler: null,
        },
        0,
      );
    });
  }
}

class HarnessUpdater extends AppUpdater {
  constructor(
    version: string,
    userDataPath: string,
    github: FakeGitHub,
    platform: NodeJS.Platform = "darwin",
  ) {
    super(null, {
      version,
      name: "Otto",
      isPackaged: true,
      appUpdateConfigPath: path.join(userDataPath, "app-update.yml"),
      userDataPath,
      baseCachePath: userDataPath,
      whenReady: () => Promise.resolve(),
      relaunch: () => undefined,
      quit: () => undefined,
      onQuit: () => undefined,
    });
    this.logger = null;
    this.autoDownload = false;
    // electron-updater reads these two internals when it creates a provider.
    Reflect.set(this, "_testOnlyOptions", { platform });
    Reflect.set(this, "httpExecutor", {
      request: async (options: { protocol: string; hostname: string; path: string }) =>
        github.respond(new URL(`${options.protocol}//${options.hostname}${options.path}`)),
    });
  }

  protected async doDownloadUpdate(downloadUpdateOptions: {
    updateInfoAndProvider: {
      info: unknown;
      provider: { resolveFiles(info: unknown): { url: URL }[] };
    };
  }): Promise<string[]> {
    const { info, provider } = downloadUpdateOptions.updateInfoAndProvider;
    return provider.resolveFiles(info).map((file) => file.url.href);
  }

  quitAndInstall(): void {}
}

type Reader = (updater: HarnessUpdater) => void;

/** The configuration Otto shipped before 0.10, reading app-update.yml's GitHub feed. */
function shippedReader(channel: "stable" | "beta"): Reader {
  return (updater) => {
    updater.setFeedURL({ provider: "github", owner: "Draek2077", repo: "otto-code" });
    updater.allowPrerelease = channel === "beta";
    updater.channel = channel === "beta" ? "beta" : "latest";
    updater.allowDowngrade = false;
  };
}

/** The configuration ElectronAppUpdateRuntime applies in this version. */
function currentReader(channel: AppReleaseChannel): Reader {
  return (updater) => {
    configureAppUpdateFeed(updater, channel);
  };
}

let userDataPath = "";

beforeAll(async () => {
  userDataPath = await mkdtemp(path.join(os.tmpdir(), "otto-update-feed-"));
});

afterAll(async () => {
  await rm(userDataPath, { recursive: true, force: true });
});

async function check(
  github: FakeGitHub,
  reader: Reader,
  installedVersion: string,
): Promise<string> {
  const updater = new HarnessUpdater(installedVersion, userDataPath, github);
  reader(updater);
  try {
    const result = await updater.checkForUpdates();
    if (!result) {
      return "inactive";
    }
    return result.isUpdateAvailable ? `update ${result.updateInfo.version}` : "up to date";
  } catch (error) {
    return `error ${(error as { code?: string }).code ?? (error as Error).message}`;
  }
}

function githubWithStableHistory(): FakeGitHub {
  const github = new FakeGitHub();
  for (let patch = 0; patch <= 3; patch += 1) {
    github.publishStable(`0.21.${patch}`);
  }
  return github;
}

describe("Otto Stable and Beta updates", () => {
  it("preserves channel selection across an upgrade, including promotion and opting out", async () => {
    const github = githubWithStableHistory();
    expect(await check(github, currentReader("beta"), "0.21.3")).toBe("up to date");
    for (let number = 1; number <= 12; number += 1) {
      const version = "0.21.4-beta." + number;
      github.publishBeta(version);
      for (const configure of [shippedReader, currentReader]) {
        expect(await check(github, configure("stable"), "0.21.3")).toBe("up to date");
        expect(await check(github, configure("beta"), "0.21.3")).toBe("update " + version);
      }
      expect(await check(github, currentReader("stable"), version)).toBe("up to date");
    }
    github.publishStable("0.21.4");
    for (const configure of [shippedReader, currentReader]) {
      for (const channel of ["stable", "beta"] as const) {
        expect(await check(github, configure(channel), "0.21.4-beta.12")).toBe("update 0.21.4");
      }
    }
    github.publishBeta("0.21.5-beta.1");
    expect(await check(github, currentReader("stable"), "0.21.4")).toBe("up to date");
    expect(await check(github, currentReader("beta"), "0.21.4")).toBe("update 0.21.5-beta.1");
  });

  it("orders a Beta after the Stable it follows and before the next one", async () => {
    const github = githubWithStableHistory();
    github.publishBeta("0.21.4-beta.1402");

    expect(await check(github, currentReader("beta"), "0.21.4-beta.1401")).toBe(
      "update 0.21.4-beta.1402",
    );
    expect(await check(github, currentReader("beta"), "0.21.4-beta.1402")).toBe("up to date");
    // Opting into Beta from a newer Stable never downgrades.
    expect(await check(github, currentReader("beta"), "0.21.4")).toBe("up to date");
  });

  it("resolves versioned Beta download URLs across macOS, Linux, and Windows", async () => {
    const github = githubWithStableHistory();
    const version = "0.21.4-beta.1801";
    github.publishBeta(version);

    const expectedByPlatform: [NodeJS.Platform, string][] = [
      [
        "darwin",
        `https://github.com/Draek2077/otto-code/releases/download/v${version}/Otto-${version}-arm64.zip`,
      ],
      [
        "linux",
        `https://github.com/Draek2077/otto-code/releases/download/v${version}/Otto-x86_64.AppImage`,
      ],
      [
        "win32",
        `https://github.com/Draek2077/otto-code/releases/download/v${version}/Otto-Setup-${version}.exe`,
      ],
    ];

    for (const [platform, expectedUrl] of expectedByPlatform) {
      const updater = new HarnessUpdater("0.21.3", userDataPath, github, platform);
      configureAppUpdateFeed(updater, "beta");
      const result = await updater.checkForUpdates();
      expect(result?.isUpdateAvailable).toBe(true);
      expect(result?.updateInfo.version).toBe(version);
      expect(await updater.downloadUpdate(result?.cancellationToken)).toEqual([expectedUrl]);
    }
  });

  it("downloads and SHA-512 verifies a versioned Beta installer over HTTP", async () => {
    const version = "0.21.4-beta.1801";
    const tag = `v${version}`;
    const payload = Buffer.from("otto-beta-appimage-binary-payload-v1");
    const fixture = await startLoopbackBetaFixture({ version, payload });

    try {
      const { updater, configuredOptions } = await fixture.createUpdater();
      expect(configuredOptions).toEqual([
        { provider: "github", owner: "Draek2077", repo: "otto-code" },
      ]);
      const checkResult = await updater.checkForUpdates();
      expect(checkResult?.isUpdateAvailable).toBe(true);
      expect(checkResult?.updateInfo.version).toBe(version);

      const downloadedFiles = await updater.downloadUpdate(checkResult?.cancellationToken);
      expect(downloadedFiles).toHaveLength(1);
      expect(await readFile(downloadedFiles[0])).toEqual(payload);
      expect(fixture.requestedPaths).toEqual([
        `${RELEASES_PATH}.atom`,
        `${RELEASES_PATH}/download/${tag}/beta-linux.yml`,
        `${RELEASES_PATH}/download/${tag}/Otto-x86_64.AppImage`,
      ]);

      fixture.setServedPayload(Buffer.from("tampered-beta-appimage-binary-payload!"));
      const { updater: tamperUpdater, configuredOptions: tamperOptions } =
        await fixture.createUpdater();
      expect(tamperOptions).toEqual([
        { provider: "github", owner: "Draek2077", repo: "otto-code" },
      ]);
      const tamperCheck = await tamperUpdater.checkForUpdates();
      await expect(tamperUpdater.downloadUpdate(tamperCheck?.cancellationToken)).rejects.toThrow(
        /sha512 checksum mismatch/i,
      );
    } finally {
      await fixture.cleanup();
    }
  });
});

async function startLoopbackBetaFixture({
  version,
  payload,
}: {
  version: string;
  payload: Buffer;
}) {
  const tag = `v${version}`;
  const sha512 = createHash("sha512").update(payload).digest("base64");
  const betaLinuxYml = [
    `version: ${version}`,
    "files:",
    "  - url: Otto-x86_64.AppImage",
    `    sha512: ${sha512}`,
    `    size: ${payload.byteLength}`,
    "path: Otto-x86_64.AppImage",
    `sha512: ${sha512}`,
    "releaseDate: '2026-12-18T05:00:00.000Z'",
    "",
  ].join("\n");
  const atomXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<feed xmlns="http://www.w3.org/2005/Atom">' +
    `<entry><title>${tag}</title><link rel="alternate" type="text/html" href="http://127.0.0.1${RELEASES_PATH}/tag/${tag}"/><content>No content.</content></entry>` +
    `<entry><title>v0.21.3</title><link rel="alternate" type="text/html" href="http://127.0.0.1${RELEASES_PATH}/tag/v0.21.3"/><content>No content.</content></entry>` +
    "</feed>";

  const requestedPaths: string[] = [];
  let servedPayload = payload;
  const server = createServer((req, res) => {
    const requestPath = req.url ?? "/";
    requestedPaths.push(requestPath);
    if (requestPath === `${RELEASES_PATH}.atom`) {
      res.writeHead(200, { "content-type": "application/atom+xml" });
      res.end(atomXml);
      return;
    }
    if (requestPath === `${RELEASES_PATH}/download/${tag}/beta-linux.yml`) {
      res.writeHead(200, { "content-type": "text/yaml" });
      res.end(betaLinuxYml);
      return;
    }
    if (requestPath === `${RELEASES_PATH}/download/${tag}/Otto-x86_64.AppImage`) {
      res.writeHead(200, {
        "content-type": "application/octet-stream",
        "content-length": String(servedPayload.byteLength),
      });
      res.end(servedPayload);
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
  });

  const rootDir = await mkdtemp(path.join(os.tmpdir(), "otto-beta-download-"));
  const installedAppImage = path.join(rootDir, "installed-Otto-x86_64.AppImage");
  await writeFile(installedAppImage, "previous-stable-appimage");

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const previousAppImageEnv = process.env.APPIMAGE;
  process.env.APPIMAGE = installedAppImage;

  let updaterCount = 0;
  const createUpdater = async () => {
    updaterCount += 1;
    const cacheDir = await mkdtemp(path.join(rootDir, `cache-${updaterCount}-`));
    const configPath = path.join(cacheDir, "app-update.yml");
    await writeFile(
      configPath,
      "provider: github\nowner: Draek2077\nrepo: otto-code\nupdaterCacheDirName: otto-updater\n",
    );
    const updater = new AppImageUpdater(null, {
      version: "0.21.3",
      name: "Otto",
      isPackaged: true,
      appUpdateConfigPath: configPath,
      userDataPath: cacheDir,
      baseCachePath: cacheDir,
      whenReady: () => Promise.resolve(),
      relaunch: () => undefined,
      quit: () => undefined,
      onQuit: () => undefined,
    });
    updater.logger = null;
    updater.autoDownload = false;
    updater.disableDifferentialDownload = true;
    Reflect.set(updater, "_testOnlyOptions", { platform: "linux" });
    Reflect.set(updater, "httpExecutor", new LoopbackHttpExecutor());

    const configuredOptions: unknown[] = [];
    const realSetFeedUrl = updater.setFeedURL.bind(updater);
    configureAppUpdateFeed(
      {
        setFeedURL(options) {
          configuredOptions.push(options);
          realSetFeedUrl({
            ...options,
            protocol: "http",
            host: `127.0.0.1:${port}`,
          });
        },
        set allowPrerelease(value: boolean) {
          updater.allowPrerelease = value;
        },
        get allowPrerelease() {
          return updater.allowPrerelease;
        },
        set channel(value: string | null) {
          updater.channel = value;
        },
        get channel() {
          return updater.channel;
        },
        set allowDowngrade(value: boolean) {
          updater.allowDowngrade = value;
        },
        get allowDowngrade() {
          return updater.allowDowngrade;
        },
      },
      "beta",
    );
    return { updater, configuredOptions };
  };

  return {
    requestedPaths,
    setServedPayload(nextPayload: Buffer) {
      servedPayload = nextPayload;
    },
    createUpdater,
    async cleanup() {
      if (previousAppImageEnv === undefined) {
        delete process.env.APPIMAGE;
      } else {
        process.env.APPIMAGE = previousAppImageEnv;
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(rootDir, { recursive: true, force: true });
    },
  };
}
