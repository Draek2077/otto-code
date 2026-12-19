/** @vitest-environment jsdom */
import { JSDOM, VirtualConsole } from "jsdom";
import { expect, test } from "vitest";
import { INTERACTIVE_VIEW_THEME_STYLE_ID } from "./view-bridge";
import { guidedViewFixture } from "./guided-view-fixture";

test.each(["architecture", "sequence"] as const)(
  "the Otto theme targets the %s viewer's generated titles and progress count",
  (kind) => {
    const dom = new JSDOM(guidedViewFixture(kind), {
      runScripts: "dangerously",
      pretendToBeVisual: true,
      virtualConsole: new VirtualConsole(),
    });
    try {
      const { document, getComputedStyle } = dom.window;
      const guide = document.querySelector<HTMLElement>("#guided-views")!;
      const count = guide.querySelector("#guided-view-count")!;
      expect(guide.hidden).toBe(false);
      expect(count.textContent).toBe("0 / 3");
      const titles = guide.querySelectorAll("#guided-view-label, .guided-view-chapter-title");
      expect(titles).toHaveLength(4);
      const chapter = guide.querySelector<HTMLButtonElement>(".guided-view-chapter")!;
      chapter.click();
      expect(chapter.getAttribute("aria-pressed")).toBe("true");
      expect(count.textContent).toBe("1 / 3");
      expect(guide.querySelector("#guided-view-label")?.textContent).toBe(
        chapter.querySelector(".guided-view-chapter-title")?.textContent,
      );
      guide.querySelector<HTMLButtonElement>("#guided-view-all")!.click();
      expect(count.textContent).toBe("0 / 3");
      expect(chapter.getAttribute("aria-pressed")).toBe("false");
      // jsdom ignores selector specificity. Check the Otto layer in isolation;
      // the browser test measures the real cascade and card geometry.
      for (const style of document.querySelectorAll("style")) {
        if (style.id !== INTERACTIVE_VIEW_THEME_STYLE_ID) style.remove();
      }
      expect(getComputedStyle(document.body).padding).toBe("0px");
      const diagram = document.querySelector<HTMLElement>(".diagram-container")!;
      expect(getComputedStyle(diagram).paddingBottom).toBe("8px");
      const chapters = guide.querySelector<HTMLElement>(".guided-view-chapters")!;
      expect(getComputedStyle(chapters).overflowX).toBe("auto");
      expect(getComputedStyle(count).whiteSpace).toBe("nowrap");
      for (const title of titles) {
        expect(getComputedStyle(title).whiteSpace).toBe("normal");
        expect(getComputedStyle(title).overflowWrap).toBe("anywhere");
      }
    } finally {
      dom.window.close();
    }
  },
);
