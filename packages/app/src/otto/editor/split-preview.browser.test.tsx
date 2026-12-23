import { cleanup, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RetainedPanel } from "@/components/retained-panel";
import { EditorSplitPreview } from "./split-preview";

beforeEach(() => {
  vi.stubGlobal("React", React);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const scrollStyle = { height: 200, overflow: "auto" };
const pageStyle = { height: 3000 };
const source = <div>Source</div>;
function renderPreview(active: boolean) {
  return (
    <RetainedPanel active={active}>
      <div data-testid="scroll" style={scrollStyle}>
        <div style={pageStyle}>Long Markdown</div>
      </div>
      <iframe
        sandbox="allow-same-origin"
        title="HTML"
        srcDoc="<p style='height:3000px'>Long HTML</p>"
      />
    </RetainedPanel>
  );
}

function renderMode(mode: "editor" | "preview") {
  return (
    <EditorSplitPreview mode={mode} source={source} preview={renderPreview(mode === "preview")} />
  );
}

it("retains preview scroll and the loaded document when switching to source and back", async () => {
  const view = render(renderMode("preview"));
  const scroll = screen.getByTestId("scroll");
  const frame = screen.getByTitle<HTMLIFrameElement>("HTML");
  await waitFor(() => expect(frame.contentDocument?.body.textContent).toContain("Long HTML"));
  const originalDocument = frame.contentDocument;
  frame.contentWindow?.scrollTo(0, 1200);
  scroll.scrollTop = 1200;
  expect(frame.contentWindow?.scrollY).toBe(1200);
  expect(scroll.scrollTop).toBe(1200);
  view.rerender(renderMode("editor"));
  expect(screen.getByText("Source")).toBeTruthy();
  view.rerender(renderMode("preview"));
  expect(screen.getByTestId("scroll").scrollTop).toBe(1200);
  expect(screen.getByTitle<HTMLIFrameElement>("HTML").contentDocument).toBe(originalDocument);
  expect(frame.contentWindow?.scrollY).toBe(1200);
});
