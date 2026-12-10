import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { ConfigSnapshot } from "../../api/types";
import { useWorkspaceDraft } from "../../providers/ConfigDraftProvider";
const WizardDialog = lazy(() => import("./OnboardingWizard"));

const storageKey = "shiritaibot.onboarding.v1";
const OpenWizard = createContext<(() => void) | undefined>(undefined);
type Status = "completed" | "dismissed";
function remember(status: Status) {
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        status,
        completedAt: new Date().toISOString(),
        version: 1,
      }),
    );
  } catch {
    /* Storage may be unavailable. */
  }
}
export function OpenOnboardingButton() {
  const open = useContext(OpenWizard);
  const { dirty } = useWorkspaceDraft();
  const { t } = useTranslation("onboarding");
  return (
    <button
      type="button"
      className="settings-wizard-action"
      disabled={!open || dirty}
      title={dirty ? t("dirty") : undefined}
      onClick={open}
    >
      {t("open")}
    </button>
  );
}
export function OnboardingProvider({ children }: { children: ReactNode }) {
  const { saved } = useWorkspaceDraft();
  const [initial, setInitial] = useState<ConfigSnapshot | null>(null);
  const checked = useRef(false);
  useEffect(() => {
    if (!saved || checked.current) return;
    checked.current = true;
    if (!saved.forceOnboarding) {
      try {
        if (localStorage.getItem(storageKey)) return;
      } catch {
        /* Use this tab only. */
      }
      const { providers, routes } = saved.settings;
      if (
        providers.some((p) => p.enabled) &&
        (routes?.agent?.length || routes?.chat?.length)
      ) {
        remember("dismissed");
        return;
      }
    }
    setInitial(saved);
  }, [saved]);
  return (
    <OpenWizard.Provider value={saved ? () => setInitial(saved) : undefined}>
      {children}
      {initial && (
        <Suspense fallback={null}>
          <WizardDialog
            initial={initial}
            close={(status) => {
              remember(status);
              setInitial(null);
            }}
          />
        </Suspense>
      )}
    </OpenWizard.Provider>
  );
}
