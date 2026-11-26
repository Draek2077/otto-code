import { useCallback } from "react";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSwitch } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";
import { confirmDialog } from "@/utils/confirm-dialog";
import { useZoomRecorderStatus } from "./use-status";
import { useRecorderControl } from "./use-control";

export function ZoomRecorderSettings() {
  const { bridge, status } = useZoomRecorderStatus();
  const control = useRecorderControl(bridge, status);
  const removeModel = control.deleteModel;
  const deleteModel = useCallback(async () => {
    if (!bridge) return;
    if (
      await confirmDialog({
        title: "Delete downloaded model?",
        message: "Zoom recording will be turned off. Your meeting notes are kept.",
        confirmLabel: "Delete model",
        destructive: true,
      })
    )
      await removeModel();
  }, [bridge, removeModel]);
  if (!bridge || !status?.available) return null;
  return (
    <SettingsSection title="Meetings">
      {control.error ? <Alert variant="error" description={control.error} /> : null}
      <SettingsCard>
        <SettingsSwitch
          label="Record Zoom meetings"
          hint="Records and transcribes Zoom audio on this computer when enabled."
          value={control.enabled}
          disabled={control.pending}
          onValueChange={control.setEnabled}
        />
        <SettingsRow label="Recorder status" hint={status.detail} />
        {status.modelBytes > 0 ? (
          <SettingsRow
            label="Downloaded model"
            hint={`${Math.round(status.modelBytes / (1024 * 1024))} MB`}
          >
            <Button variant="destructive" disabled={control.pending} onPress={deleteModel}>
              Delete model
            </Button>
          </SettingsRow>
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );
}
