// OTTO(settings): built-in controls stay available outside the third-party gallery.
import { PluginGalleryPage } from "@/plugins/gallery";
import { View } from "react-native";
import { OttoProviderSettingsMenu } from "@/otto/provider-settings-menu"; // OTTO(provider-settings)
import { BrainSettingsEntry } from "@/otto/brain/integration/settings-entry"; // OTTO(brain-ui): built-in settings entry.
import { IntegrationSettingsEntry } from "@/otto/integrations/settings-entry"; // OTTO(integration): shared host authorization.
import { SpeechSettingsEntry } from "@/otto/speech/settings-entry"; // OTTO(speech)
import { KnowledgeSettingsEntry } from "@/otto/knowledge/settings-entry"; // OTTO(knowledge): built-in settings entry.
import { StorageSettingsEntries } from "@/otto/settings/storage-entries"; // OTTO(storage-settings)

export function HostPluginsPage({ serverId }: { serverId: string }) {
  return (
    <>
      <HostPluginSettings serverId={serverId} />
      <PluginGalleryPage serverId={serverId} />
    </>
  );
}

export function HostPluginSettings({ serverId }: { serverId: string }) {
  return (
    <View testID="otto-host-plugin-settings">
      {/* OTTO(provider-settings) */}
      <OttoProviderSettingsMenu serverId={serverId} />
      {/* OTTO(brain-ui) */}
      <BrainSettingsEntry serverId={serverId} />
      {/* OTTO(integration) */}
      <IntegrationSettingsEntry serverId={serverId} />
      {/* OTTO(speech) */}
      <SpeechSettingsEntry serverId={serverId} />
      {/* OTTO(knowledge) */}
      <KnowledgeSettingsEntry serverId={serverId} />
      {/* OTTO(storage-settings) */}
      <StorageSettingsEntries serverId={serverId} />
    </View>
  );
}
