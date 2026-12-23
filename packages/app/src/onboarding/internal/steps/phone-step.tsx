import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import Globe from "lucide-react-native/icons/globe";
import Download from "lucide-react-native/icons/download";
import { OTTO_APP_BASE_URL, OTTO_WEBSITE_URL } from "@getpaseo/protocol/otto/identity";
import { Button } from "@/components/ui/button";
import { WaysToConnect } from "@/devices";
import { ICON_SIZE } from "@/styles/theme";
import { openExternalUrl } from "@/utils/open-external-url";

// OTTO(mobile): Android is distributed as an APK. iOS uses the web client.
const renderWebIcon = (color: string) => <Globe color={color} size={ICON_SIZE.sm} />;
const renderDownloadIcon = (color: string) => <Download color={color} size={ICON_SIZE.sm} />;

function openUrl(url: string) {
  void openExternalUrl(url).catch(console.error);
}

/** Get the app, then connect it the same ways the host's Devices settings offer. */
export function PhoneStep({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const openWebApp = useCallback(() => openUrl(OTTO_APP_BASE_URL), []);
  const openDownloads = useCallback(() => openUrl(OTTO_WEBSITE_URL + "/download"), []);

  return (
    <View style={styles.container}>
      <View style={styles.storeLinks}>
        <Button variant="outline" leftIcon={renderDownloadIcon} onPress={openDownloads}>
          {t("onboarding.setup.steps.phone.androidApk")}
        </Button>
        <Button variant="outline" leftIcon={renderWebIcon} onPress={openWebApp}>
          {t("onboarding.setup.steps.phone.webApp")}
        </Button>
      </View>
      <WaysToConnect serverId={serverId} />
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: {
    gap: theme.spacing[6],
  },
  storeLinks: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: theme.spacing[2],
  },
}));
