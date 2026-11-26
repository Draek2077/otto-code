import { z } from "zod";
import {
  autonomousDefaults,
  autonomousStoredPreferences,
  type AutonomousPreferences,
} from "./autonomous/preferences";

export interface ActionGroupingPreferences extends AutonomousPreferences {
  groupConsecutiveActions: boolean;
  promptSuggestionsEnabled: boolean;
}
// Retain the 0.9 preference and default, including an explicit opt-out.
export const actionGroupingDefaults: ActionGroupingPreferences = {
  ...autonomousDefaults,
  groupConsecutiveActions: true,
  promptSuggestionsEnabled: true,
};
export const actionGroupingStoredPreferences = {
  ...autonomousStoredPreferences,
  groupConsecutiveActions: z.boolean().catch(true),
  promptSuggestionsEnabled: z.boolean().catch(true),
};
