import { cleanup, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nextProvider } from "react-i18next";
import { DictationOverlay } from "@/components/dictation-controls";
import { i18n } from "@/i18n/i18next";

beforeEach(() => {
  vi.stubGlobal("React", React);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps the timer and all dictation controls separate beside a vertical rail", async () => {
  const { container } = render(
    <I18nextProvider i18n={i18n}>
      <DictationOverlay
        status="recording"
        isRecording
        isProcessing={false}
        duration={62}
        volume={0.5}
        onCancel={vi.fn()}
        onAccept={vi.fn()}
        onAcceptAndSend={vi.fn()}
      />
    </I18nextProvider>,
  );
  const status = screen.getByTestId("dictation-status");
  expect(status.textContent).toContain("01:02");
  const controls = ["Cancel dictation", "Insert transcription", "Insert transcription and send"];
  for (const width of [178, 460]) {
    container.style.width = width + "px";
    await waitFor(() => {
      const indicator = screen.getByTestId("dictation-status").getBoundingClientRect();
      const frame = container.getBoundingClientRect();
      for (const name of controls) {
        const button = screen.getByRole("button", { name });
        const box = button.getBoundingClientRect();
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.left).toBeGreaterThanOrEqual(frame.left);
        expect(box.right).toBeLessThanOrEqual(frame.right);
        if (width === 178) expect(indicator.bottom).toBeLessThanOrEqual(box.top);
        else expect(indicator.right <= box.left || indicator.left >= box.right).toBe(true);
        expect(
          button.contains(
            document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
          ),
        ).toBe(true);
      }
    });
  }
});
