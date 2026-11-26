import { useCallback } from "react";
import { View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SettingsSelect, SettingsSwitch } from "@/components/settings";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { settingsStyles } from "@/styles/settings";
import { APP_SETTINGS_QUERY_KEY } from "@/hooks/use-settings/storage";
import { saveAppSettings, useAppSettings, type AppSettings } from "@/hooks/use-settings";
import { FOLLOW_PROMPT_SUGGESTIONS_LIMITS, type FollowPromptSuggestionsLimit } from "./preferences";

const options = FOLLOW_PROMPT_SUGGESTIONS_LIMITS.map((value) => ({
  value,
  label: value === "unlimited" ? "Unlimited" : value,
}));
type Update = Pick<
  Partial<AppSettings>,
  "followPromptSuggestions" | "followPromptSuggestionsLimit"
>;

export function AutonomousModeSettings() {
  const { settings, isLoading } = useAppSettings();
  const queryClient = useQueryClient();
  const write = useMutation({
    onError: () => queryClient.invalidateQueries({ queryKey: APP_SETTINGS_QUERY_KEY }),
    mutationFn: (updates: Update) => saveAppSettings({ queryClient, updates }),
  });
  const { mutate } = write;
  const changeDefault = useCallback(
    (followPromptSuggestions: boolean) => mutate({ followPromptSuggestions }),
    [mutate],
  );
  const changeLimit = useCallback(
    (followPromptSuggestionsLimit: FollowPromptSuggestionsLimit) =>
      mutate({ followPromptSuggestionsLimit }),
    [mutate],
  );
  const retry = useCallback(() => {
    if (write.variables) mutate(write.variables);
  }, [mutate, write.variables]);
  if (!settings.promptSuggestionsEnabled) return null;
  return (
    <>
      <SettingsSwitch
        label="Follow prompt suggestions"
        hint="Default Autonomous mode for new chats. Each chat keeps its own toggle in the message box."
        value={settings.followPromptSuggestions}
        onValueChange={changeDefault}
        disabled={isLoading || write.isPending}
        testID="settings-follow-prompt-suggestions-switch"
      />
      <View style={settingsStyles.rowBorder}>
        <SettingsSelect
          label="Suggestions in a row"
          hint="Pause after this many automatic follow-ups. Sending your own message resets the count. Unlimited follows until suggestions stop."
          value={settings.followPromptSuggestionsLimit}
          options={options}
          onValueChange={changeLimit}
          disabled={isLoading || write.isPending}
          testID="settings-follow-prompt-suggestions-limit"
        />
      </View>
      {write.isError ? (
        <Alert variant="error" size="sm" description="Autonomous mode settings could not be saved.">
          <Button variant="outline" size="xs" onPress={retry}>
            Retry
          </Button>
        </Alert>
      ) : null}
    </>
  );
}
