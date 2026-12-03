import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useConfigDraft } from "../hooks/useConfigDraft";
import { applyInstanceLocale } from "../i18n";
import { setOwnerTimeZone } from "../lib/utils";
import { useAuth } from "./AuthProvider";
const Draft = createContext<ReturnType<typeof useConfigDraft> | null>(null);
export function useWorkspaceDraft() {
  const draft = useContext(Draft);
  if (!draft) throw new Error("Missing ConfigDraftProvider");
  return draft;
}
export function ConfigDraftProvider({ children }: { children: ReactNode }) {
  const { client } = useAuth();
  const draft = useConfigDraft(client);
  const settings = draft.saved?.settings;
  setOwnerTimeZone(settings?.proactive.timezone);
  useEffect(() => {
    applyInstanceLocale(settings?.locale);
  }, [settings?.locale]);
  return <Draft.Provider value={draft}>{children}</Draft.Provider>;
}
