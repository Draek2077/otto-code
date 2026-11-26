import { z } from "zod";

export interface RecorderPreferences {
  zoomRecorderEnabled: boolean | null;
  zoomRecorderPaused: boolean;
}

// Null inherits the native recorder's saved opt-in until the user changes it.
export const recorderPreferenceDefaults: RecorderPreferences = {
  zoomRecorderEnabled: null,
  zoomRecorderPaused: false,
};
export const recorderStoredPreferences = {
  zoomRecorderEnabled: z.boolean().nullable().catch(null),
  zoomRecorderPaused: z.boolean().catch(false),
};
