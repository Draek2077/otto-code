import { createContext } from "react";

/** Report the space used by host-owned footer icons to the shared shell solver. */
export const ReportFooterIconWidth = createContext<(width: number) => void>(() => {});
