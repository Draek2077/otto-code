// OTTO(chat): exercise the same visible activity indicators as the shipped app.
import { expect, type Locator, type Page } from "@playwright/test";
import { expectComposerVisible } from "./composer";
import { openAgentRoute, seedMockAgentWorkspace, type MockAgentWorkspace } from "./mock-agent";

const HELD_TOOL_CALL_PROMPT = "Hold a running shell tool call for 600000ms.";

export function workingLoader(page: Page): Locator {
  return page.getByTestId("turn-working-spinner").filter({ visible: true });
}

export function statusRings(page: Page): Locator {
  return page.getByTestId("status-ring").filter({ visible: true });
}

export function runningToolCall(page: Page): Locator {
  return page.getByTestId("tool-call-badge").last();
}

/**
 * Opens an agent whose turn is one running tool call and nothing else: the two-orbit working spinner, the
 * tool-call label shimmer and the status rings are all on screen, and nothing streams.
 */
export async function openQuietRunningTurn(page: Page): Promise<MockAgentWorkspace> {
  const agent = await seedMockAgentWorkspace({
    repoPrefix: "running-indicators-",
    title: "Running indicators",
  });
  try {
    await openAgentRoute(page, { workspaceId: agent.workspaceId, agentId: agent.agentId });
    await expectComposerVisible(page);
    await agent.client.sendAgentMessage(agent.agentId, HELD_TOOL_CALL_PROMPT);
    await expect(workingLoader(page)).toBeVisible({ timeout: 30_000 });
    await expect(runningToolCall(page)).toBeVisible();
    await expect(statusRings(page).first()).toBeVisible();
    // Park the pointer on empty chat so no hover state repaints during a measurement.
    await page.mouse.move(900, 300);
    return agent;
  } catch (error) {
    await agent.cleanup();
    throw error;
  }
}

/**
 * Opens an idle chat while an agent runs in another workspace: the only thing moving on screen is
 * the running workspace's status ring in the sidebar.
 */
export async function openIdleChatBesideRunningAgent(page: Page): Promise<{
  cleanup(): Promise<void>;
}> {
  const running = await seedMockAgentWorkspace({
    repoPrefix: "running-beside-",
    title: "Running beside",
    initialPrompt: HELD_TOOL_CALL_PROMPT,
  });
  try {
    const idle = await seedMockAgentWorkspace({ repoPrefix: "idle-chat-", title: "Idle chat" });
    const cleanup = async () => {
      await idle.cleanup();
      await running.cleanup();
    };
    try {
      await openAgentRoute(page, { workspaceId: idle.workspaceId, agentId: idle.agentId });
      await expectComposerVisible(page);
      await expect(statusRings(page).first()).toBeVisible({ timeout: 30_000 });
      await expect(workingLoader(page)).toHaveCount(0);
      await page.mouse.move(900, 300);
      return { cleanup };
    } catch (error) {
      await cleanup();
      throw error;
    }
  } catch (error) {
    await running.cleanup().catch(() => undefined);
    throw error;
  }
}

/** Every angle the first visible status ring's slower orbit is seen at over the window, in degrees. */
export async function recordRingAngles(
  page: Page,
  windowMs: number,
  indicator = statusRings(page),
): Promise<number[]> {
  return indicator.first().evaluate(
    (ring, sampleWindowMs) =>
      new Promise<number[]>((resolve, reject) => {
        const turning = document
          .getAnimations()
          .map((animation) => animation.effect)
          .filter((effect): effect is KeyframeEffect => effect instanceof KeyframeEffect)
          .find(
            (effect) =>
              effect.target &&
              ring.contains(effect.target) &&
              effect.getKeyframes().some((frame) => frame.transform === "rotate(720deg)"),
          );
        const orbit = turning?.target;
        if (!orbit) {
          reject(new Error("The status ring is not turning"));
          return;
        }
        const angles = new Set<number>();
        const startedAt = performance.now();
        const sample = () => {
          const { a, b } = new DOMMatrixReadOnly(getComputedStyle(orbit).transform);
          const degrees = (Math.atan2(b, a) * 180) / Math.PI;
          angles.add(Math.round(((degrees + 360) % 360) * 100) / 100);
          if (performance.now() - startedAt >= sampleWindowMs) {
            resolve([...angles].sort((first, second) => first - second));
            return;
          }
          requestAnimationFrame(sample);
        };
        sample();
      }),
    windowMs,
  );
}

export interface IndicatorTurnovers {
  /** Frames sampled, one per animation frame. */
  frames: number;
  /** The frames on which the ring's orbit moved. */
  ring: number[];
  /** The frames on which the tool-call shimmer's band moved. */
  shimmer: number[];
  /** Every horizontal offset the shimmer's band was seen at, in px. */
  shimmerOffsets: number[];
}

/**
 * Watches the first visible status ring and the running tool call's shimmer on every animation
 * frame over the window, and reports on which frames each of them moved.
 */
export async function recordIndicatorTurnovers(
  page: Page,
  windowMs: number,
): Promise<IndicatorTurnovers> {
  const ring = await statusRings(page).first().elementHandle();
  const shimmer = await runningToolCall(page).getByTestId("label-shimmer").elementHandle();
  return page.evaluate(
    ({ ring: ringRoot, shimmer: shimmerRoot, sampleWindowMs }) =>
      new Promise<IndicatorTurnovers>((resolve, reject) => {
        const movingTarget = (root: Element | null) =>
          document
            .getAnimations()
            .map((animation) => animation.effect)
            .filter((effect): effect is KeyframeEffect => effect instanceof KeyframeEffect)
            .find(
              (effect) =>
                effect.target &&
                root?.contains(effect.target) &&
                (root !== ringRoot ||
                  effect.getKeyframes().some((frame) => frame.transform === "rotate(720deg)")),
            )?.target;
        const orbit = movingTarget(ringRoot);
        const band = movingTarget(shimmerRoot);
        if (!orbit || !band) {
          reject(new Error("The status ring and the shimmer are not both moving"));
          return;
        }
        const read = (element: Element) => getComputedStyle(element).transform;
        const turnovers: IndicatorTurnovers = {
          frames: 0,
          ring: [],
          shimmer: [],
          shimmerOffsets: [],
        };
        const offsets = new Set<number>();
        let previous = { ring: read(orbit), shimmer: read(band) };
        const startedAt = performance.now();
        const sample = () => {
          const current = { ring: read(orbit), shimmer: read(band) };
          turnovers.frames += 1;
          if (current.ring !== previous.ring) turnovers.ring.push(turnovers.frames);
          if (current.shimmer !== previous.shimmer) turnovers.shimmer.push(turnovers.frames);
          offsets.add(Math.round(new DOMMatrixReadOnly(current.shimmer).e * 100) / 100);
          previous = current;
          if (performance.now() - startedAt >= sampleWindowMs) {
            turnovers.shimmerOffsets = [...offsets].sort((first, second) => first - second);
            resolve(turnovers);
            return;
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }),
    { ring, shimmer, sampleWindowMs: windowMs },
  );
}

export interface RunningAnimation {
  name: string;
  target: string;
  durationMs: number;
  easing: string;
  iterations: number;
  properties: string[];
}

/** Every animation the document is currently running, by what it animates. */
export async function readRunningAnimations(page: Page): Promise<RunningAnimation[]> {
  return page.evaluate(() => {
    const timingKeys = new Set(["offset", "computedOffset", "easing", "composite"]);
    const running: RunningAnimation[] = [];
    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      if (animation.playState !== "running" || !(effect instanceof KeyframeEffect)) {
        continue;
      }
      const properties = new Set<string>();
      for (const keyframe of effect.getKeyframes()) {
        for (const key of Object.keys(keyframe)) {
          if (!timingKeys.has(key)) {
            properties.add(key);
          }
        }
      }
      const timing = effect.getComputedTiming();
      const target = effect.target;
      running.push({
        name: animation instanceof CSSAnimation ? animation.animationName : "script",
        target:
          target?.closest("[data-testid]")?.getAttribute("data-testid") ?? target?.tagName ?? "",
        durationMs: Number(timing.duration),
        easing: String(timing.easing),
        iterations: Number(timing.iterations),
        properties: [...properties],
      });
    }
    return running;
  });
}

/** What is currently animating, by test id. */
export async function readAnimatingTargets(page: Page): Promise<string[]> {
  const animations = await readRunningAnimations(page);
  return animations.map((animation) => animation.target);
}

/** Freezes every running animation at the same point of its cycle so a frame can be compared. */
export async function freezeAnimationsAt(page: Page, progress: number): Promise<void> {
  await page.evaluate(async (cycleProgress) => {
    for (const animation of document.getAnimations()) {
      const duration = Number(animation.effect?.getComputedTiming().duration);
      animation.pause();
      animation.currentTime = duration * cycleProgress;
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, progress);
}
