/// <reference types="vite/client" />
import template from "../../../../../vendor/archify/archify/assets/template.html?raw";
import { applyTemplate } from "../../../../../vendor/archify/archify/renderers/shared/utils.mjs";
import { darkTheme, lightTheme } from "@/styles/theme";
import { prepareInteractiveViewDocument } from "./view-bridge";
import { buildInteractiveViewTheme } from "./view-theme";

// Exercise the pinned viewer's own chapter builder with a synthetic local SVG.
export function guidedViewFixture(kind: "architecture" | "sequence") {
  const titles =
    kind === "architecture"
      ? ["Find the workspace", "Inspect the selected service boundary", "Review dependencies"]
      : [
          "Resolve the destination workspace",
          "DispatchRequestToTheSelectedHost",
          "Return the response",
        ];
  const html = applyTemplate(template, {
    title: kind,
    subtitle: "",
    locale: "en",
    svg: '<svg viewBox="0 0 300 120"><g data-node-id="source"><rect x="20" y="20" width="100" height="50"/></g></svg>',
    cards: "",
  });
  const guest = new DOMParser().parseFromString(html, "text/html");
  guest.getElementById("archify-guided-views-data")!.textContent = JSON.stringify(
    titles.map((label, i) => ({ id: "step-" + i, label, focus: ["source"] })),
  );
  const theme = kind === "architecture" ? lightTheme : darkTheme;
  return prepareInteractiveViewDocument(
    "<!doctype html>" + guest.documentElement.outerHTML,
    buildInteractiveViewTheme({ theme }),
  );
}
