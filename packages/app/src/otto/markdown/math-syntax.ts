import { math } from "micromark-extension-math";
import { mathFromMarkdown } from "mdast-util-math";

// Source adaptation must see formulas as opaque nodes before prose/HTML cleanup.
// The shared Markdown renderer still owns TeX parsing and mathematical layout.
export const MARKDOWN_MATH_SYNTAX = {
  extensions: [math()],
  mdastExtensions: [mathFromMarkdown()],
};
