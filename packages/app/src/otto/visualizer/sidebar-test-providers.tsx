import React, { useState, type PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MobilePanelsProvider } from "@/mobile-panels/provider";

/** The real panels read saved Visualizer placement, including during a dock transition. */
export function SidebarPanelProviders({ children }: PropsWithChildren) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <MobilePanelsProvider>{children}</MobilePanelsProvider>
    </QueryClientProvider>
  );
}
