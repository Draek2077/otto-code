import { createContext, useContext } from "react";
const Context = createContext(false);
export const BrainHeaderPlacement = Context.Provider;
export const useBrainHeaderPlacement = () => useContext(Context);
