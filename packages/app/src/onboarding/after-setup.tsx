// OTTO(plugin-review): defer presentation only. Catalog sync keeps queuing requests.
import { useSyncExternalStore, type ReactNode } from "react";
import { isNative } from "@/constants/platform";
import { getOnboardingModel } from "./internal/onboarding-instance";

function useDesktopSetupOpen(): boolean {
  const model = getOnboardingModel();
  const isOpen = () => model.getState().status === "open";
  return useSyncExternalStore(model.subscribe, isOpen, isOpen);
}

const useSetupOpen = isNative ? () => false : useDesktopSetupOpen;

/** Use the shell's bounded startup wait. The model can remain undecided forever
 * without a reachable setup host, while another host still needs review. */
export function AfterSetup({
  waitingForSetup,
  children,
}: {
  waitingForSetup: boolean;
  children: ReactNode;
}) {
  const open = useSetupOpen();
  return waitingForSetup || open ? null : children;
}
