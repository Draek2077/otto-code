import { createContext } from "react";

// A floating Explorer has no space allocated in the ordinary shell's tab rail.
export const ExplorerPeekWidth = createContext<number | null>(null);
