export function editorPreviewKind(path: string) {
  if (/\.(?:mmd|mermaid)$/iu.test(path)) return "mermaid" as const;
  if (/\.(?:adoc|asciidoc)$/iu.test(path)) return "asciidoc" as const;
  if (/\.(?:md|mdx|markdown)$/iu.test(path)) return "markdown" as const;
  if (/\.html?$/iu.test(path)) return "html" as const;
  return null;
}
