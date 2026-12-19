import { createContext, type ReactNode } from "react";
import type { VisualizerPreferences } from "./preferences";
export const RedockVisualizer = createContext<(() => void) | null>(null);
export interface VisualizerPipFrameProps {
  serverId: string;
  workspaceId: string;
  preferences: VisualizerPreferences;
  save(patch: Partial<VisualizerPreferences>): void;
  children: ReactNode;
  shown: boolean;
}
