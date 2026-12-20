// OTTO(identity): versioned bug reports go to the Otto repository.
import { describe, expect, it } from "vitest";

import { buildBugReportUrl } from "./bug-report";

describe("buildBugReportUrl", () => {
  it("names the running Nightly in the bug report form", () => {
    expect(buildBugReportUrl("0.21.4-nightly.20261214.1")).toBe(
      "https://github.com/Draek2077/otto-code/issues/new?template=bug-report.yml&paseo-version=0.21.4-nightly.20261214.1",
    );
  });

  it("opens the bug report form without a version when it is unknown", () => {
    expect(buildBugReportUrl(null)).toBe(
      "https://github.com/Draek2077/otto-code/issues/new?template=bug-report.yml",
    );
  });
});
