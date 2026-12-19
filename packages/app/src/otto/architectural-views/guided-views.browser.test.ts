import { expect, test } from "vitest";
import { guidedViewFixture } from "./guided-view-fixture";

function expectReadable(element: HTMLElement) {
  expect(element.clientWidth).toBeGreaterThan(0);
  expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth + 1);
  expect(element.scrollHeight).toBeLessThanOrEqual(element.clientHeight + 1);
}

test.each(["architecture", "sequence"] as const)(
  "%s guide keeps titles readable and counts aligned as its pane resizes",
  async (kind) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:1024px;height:662px;border:0";
    const loaded = new Promise<void>((resolve) =>
      frame.addEventListener("load", () => resolve(), { once: true }),
    );
    frame.srcdoc = guidedViewFixture(kind);
    document.body.appendChild(frame);
    try {
      await loaded;
      const guest = frame.contentDocument!;
      const guide = guest.querySelector<HTMLElement>("#guided-views")!;
      const count = guide.querySelector<HTMLElement>("#guided-view-count")!;
      const chapters = guide.querySelectorAll<HTMLButtonElement>(".guided-view-chapter");
      const strip = guide.querySelector<HTMLElement>(".guided-view-chapters")!;
      const diagram = guest.querySelector<HTMLElement>(".diagram-container")!;
      expect(chapters).toHaveLength(3);
      // A 1024px app window can leave under half that width for the nested viewer.
      for (const width of [1024, 480, 400, 360, 300, 1280, 480]) {
        frame.style.width = width + "px";
        await new Promise(requestAnimationFrame);
        expect(frame.contentWindow!.innerWidth).toBe(width);
        const bounds = guide.getBoundingClientRect();
        expect(diagram.getBoundingClientRect().left).toBeCloseTo(bounds.left, 0);
        expect(diagram.getBoundingClientRect().right).toBeCloseTo(bounds.right, 0);
        if (width <= 720) {
          expect(bounds.left).toBe(0);
          expect(bounds.right).toBeCloseTo(guest.documentElement.clientWidth, 0);
          const diagramStyle = frame.contentWindow!.getComputedStyle(diagram);
          expect(diagramStyle.paddingBottom).toBe("8px");
          // Archify keeps this wide fixture's SVG readable by scrolling it
          // inside the diagram, independently of the chapters above.
          expect(diagramStyle.overflowX).toBe("auto");
          expect(diagram.scrollWidth).toBeGreaterThan(diagram.clientWidth);
        }
        expect(count.textContent).toBe("0 / 3");
        const range = guest.createRange();
        range.selectNodeContents(count);
        expect(range.getClientRects()).toHaveLength(1);
        expectReadable(guide.querySelector<HTMLElement>(".guided-view-meta")!);
        expectReadable(guide.querySelector<HTMLElement>("#guided-view-label")!);
        if (width === 480 || width === 400) expectReadable(strip);
        if (width === 300) {
          expect(strip.scrollWidth).toBeGreaterThan(strip.clientWidth);
          const style = frame.contentWindow!.getComputedStyle(strip);
          expect(style.overflowX).toBe("auto");
          expect(style.getPropertyValue("scrollbar-width")).toBe("thin");
          strip.scrollLeft = strip.scrollWidth;
          await new Promise(requestAnimationFrame);
          expect(chapters[2].getBoundingClientRect().right).toBeLessThanOrEqual(
            strip.getBoundingClientRect().right + 1,
          );
          strip.scrollLeft = 0;
        }
        for (const chapter of chapters) {
          const title = chapter.querySelector<HTMLElement>(".guided-view-chapter-title")!;
          const delta = chapter.querySelector<HTMLElement>(".guided-view-chapter-delta")!;
          expectReadable(chapter);
          expectReadable(title);
          if (width === 480) {
            expect(delta.getBoundingClientRect().left).toBeCloseTo(
              title.getBoundingClientRect().left,
              0,
            );
            expect(delta.getBoundingClientRect().top).toBeGreaterThanOrEqual(
              title.getBoundingClientRect().bottom - 1,
            );
          }
        }
      }
      chapters[1].click();
      expect(count.textContent).toBe("2 / 3");
      expectReadable(guide.querySelector<HTMLElement>("#guided-view-label")!);
      const stops = chapters[1].querySelector<HTMLElement>(".guided-view-chapter-count")!;
      expectReadable(stops);
      expect(stops.hidden).toBe(false);
      const selectedTitle = chapters[1].querySelector<HTMLElement>(".guided-view-chapter-title")!;
      expect(stops.getBoundingClientRect().left).toBeCloseTo(
        selectedTitle.getBoundingClientRect().left,
        0,
      );
    } finally {
      frame.remove();
    }
  },
);
