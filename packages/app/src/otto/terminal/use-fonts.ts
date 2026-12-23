import { useFonts } from "expo-font";
import OttoNerdSymbols from "../../../assets/fonts/SymbolsNerdFontMono-Regular.ttf";

const sources = { OttoNerdSymbols };
/** One shared Expo font registration; never queries or installs host fonts. */
export function useTerminalFonts() {
  const [loaded, error] = useFonts(sources);
  // A failed optional fallback must not block the terminal.
  return { ready: loaded || !!error, error };
}
