import { createWriteStream } from "node:fs";

const GC_ATTEMPTS = 6;
const SETTINGS_PANE_TEST_ID = "settings-detail-pane";
const STRESS_ROUNDS = 4;
// React Native Web's document-level pointer listener can retain its last target.
const MAX_TRANSIENT_DETACHED_PANES = 2;

// OTTO(settings): rotate through device and host destinations as presented in Otto.
const SETTINGS_DESTINATIONS = [
  "General",
  "Hosts",
  "Appearance",
  "Sidebar",
  "Chat & panes",
  "Browser",
  "Shortcuts",
  "Notifications",
  "About",
  "Providers",
  "Tools",
  "Projects",
  "Workspaces",
  "Agents",
  "Usage",
  "Terminals",
  "Plugins",
  "Devices",
  "Daemon",
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function openSettingsDestination(page, title) {
  const sidebar = page.locator('[data-testid="settings-sidebar"]:visible');
  const button = sidebar.getByRole("button", { name: title, exact: true });
  await button.waitFor({ state: "visible" });
  await button.click();
  await page.waitForFunction(
    (expectedTitle) =>
      [...document.querySelectorAll('[data-testid="settings-detail-header-title"]')].some(
        (element) =>
          element instanceof HTMLElement &&
          element.getBoundingClientRect().width > 0 &&
          element.textContent === expectedTitle,
      ),
    title,
  );
}

async function rotateSettings(page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator('[data-testid="settings-sidebar"]:visible').waitFor({ state: "visible" });

  for (const title of SETTINGS_DESTINATIONS) {
    await openSettingsDestination(page, title);
    // OTTO(speech): the provider page lives under the host's Speech settings.
    if (title === "Agents") {
      await page.getByTestId("settings-feature-speech").getByRole("button").click();
      await page.getByTestId("speech-provider-setup").getByRole("button").click();
      await page.getByTestId("voice-settings").waitFor({ state: "visible" });
    }
  }

  await page.locator('[data-testid="settings-back-to-workspace"]:visible').click();
  await page.waitForFunction(() => !location.pathname.startsWith("/settings"));
}

// OTTO(settings): track each pane as it mounts without keeping it alive.
// Enumerating every div on the Chromium heap can stall the renderer for minutes.
async function trackSettingsPanes(page) {
  return page.evaluateHandle((testId) => {
    const selector = '[data-testid="' + testId + '"]';
    const seen = new WeakSet();
    const refs = [];
    const remember = (node) => {
      if (seen.has(node)) return;
      seen.add(node);
      refs.push(new WeakRef(node));
    };
    const visit = (root) => {
      if (!(root instanceof Element)) return;
      if (root.matches(selector)) remember(root);
      root.querySelectorAll(selector).forEach(remember);
    };
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach(visit);
        if (record.type === "attributes" && record.target.matches(selector))
          remember(record.target);
      }
    });
    visit(document.documentElement);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-testid"],
    });
    return {
      stop: () => observer.disconnect(),
      count: () => {
        if (!refs.length) throw new Error("No Settings detail panes were observed");
        return refs.filter((ref) => ref.deref()?.isConnected === false).length;
      },
    };
  }, SETTINGS_PANE_TEST_ID);
}

async function collectDetachedSettingsPanes(session, tracker) {
  let detachedPanes = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < GC_ATTEMPTS; attempt += 1) {
    await session.send("HeapProfiler.collectGarbage");
    detachedPanes = await tracker.evaluate((panes) => panes.count());
    if (detachedPanes === 0) return 0;
  }
  return detachedPanes;
}

async function captureHeapSnapshot(session, outputPath) {
  const output = createWriteStream(outputPath);
  session.on("HeapProfiler.addHeapSnapshotChunk", ({ chunk }) => output.write(chunk));
  await session.send("HeapProfiler.takeHeapSnapshot", {
    reportProgress: false,
    captureNumericValue: true,
    exposeInternals: false,
  });
  await new Promise((resolve, reject) => {
    output.end(resolve);
    output.on("error", reject);
  });
}

export async function runSettingsMemoryRegression(page) {
  const session = await page.context().newCDPSession(page);
  const tracker = await trackSettingsPanes(page);
  let detachedAfterWarmRound;
  let detachedAfterStress;
  try {
    await session.send("HeapProfiler.enable");
    await rotateSettings(page);
    detachedAfterWarmRound = await collectDetachedSettingsPanes(session, tracker);
    for (let round = 0; round < STRESS_ROUNDS; round += 1) {
      await rotateSettings(page);
    }
    detachedAfterStress = await collectDetachedSettingsPanes(session, tracker);
    if (process.env.PASEO_DESKTOP_SETTINGS_HEAP_SNAPSHOT) {
      await captureHeapSnapshot(session, process.env.PASEO_DESKTOP_SETTINGS_HEAP_SNAPSHOT);
    }
  } finally {
    await tracker.evaluate((panes) => panes.stop());
    await tracker.dispose();
    await session.detach();
  }

  assert(
    detachedAfterWarmRound <= MAX_TRANSIENT_DETACHED_PANES,
    `A warm Settings rotation retained ${detachedAfterWarmRound} detached detail panes`,
  );
  assert(
    detachedAfterStress <= detachedAfterWarmRound,
    `Settings rotations grew detached detail panes from ${detachedAfterWarmRound} to ${detachedAfterStress}`,
  );

  return {
    warmRounds: 1,
    stressRounds: STRESS_ROUNDS,
    detachedAfterWarmRound,
    detachedAfterStress,
  };
}
