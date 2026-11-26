// COMPAT(codexAssistantBoundary): added v0.10.0; remove after 2027-05-25 once
// persisted chats and supported hosts no longer inject this visual-only prefix.
const CODEX_BOUNDARY = "\n\n---\n\n";
export function assistantDisplaySource(message: string, provider: string | undefined) {
  return provider === "codex" && message.startsWith(CODEX_BOUNDARY)
    ? message.slice(CODEX_BOUNDARY.length)
    : message;
}
