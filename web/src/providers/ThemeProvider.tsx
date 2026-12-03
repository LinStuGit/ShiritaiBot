import { createContext, useContext, type ReactNode } from "react";
import { useAppearance } from "../hooks/useAppearance";
import { useNotice } from "../hooks/useNotice";
const Theme = createContext<ReturnType<typeof useAppearance> | null>(null);
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { fail } = useNotice();
  const appearance = useAppearance(fail, true);
  return <Theme.Provider value={appearance}>{children}</Theme.Provider>;
}
export function useWorkspaceAppearance() {
  const value = useContext(Theme);
  if (!value) throw new Error("Missing ThemeProvider");
  return value;
}
