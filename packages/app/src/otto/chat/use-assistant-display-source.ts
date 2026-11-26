import { useSpeechScope } from "@/otto/speech/scope";
import { useSessionStore } from "@/stores/session-store";
import { assistantDisplaySource } from "./assistant-display-source";

export function useAssistantDisplaySource(message: string) {
  const scope = useSpeechScope();
  const provider = useSessionStore((state) =>
    scope
      ? (
          state.sessions[scope.serverId]?.agents.get(scope.agentId) ??
          state.sessions[scope.serverId]?.agentDetails.get(scope.agentId)
        )?.provider
      : undefined,
  );
  return assistantDisplaySource(message, provider);
}
