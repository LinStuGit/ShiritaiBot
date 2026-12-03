import { NoticeProvider } from "./hooks/useNotice";
import { DesktopTitleBar } from "./components/DesktopTitleBar";
import { AuthProvider } from "./providers/AuthProvider";
import { RealtimeProvider } from "./providers/RealtimeProvider";
import {
  ThemeProvider,
  useWorkspaceAppearance,
} from "./providers/ThemeProvider";
import { ConfigDraftProvider } from "./providers/ConfigDraftProvider";
import { lazy, Suspense } from "react";
import { OnboardingProvider } from "./features/onboarding/OnboardingProvider";
import { LoadingBar } from "./components/LoadingBar";
import { useTranslation } from "react-i18next";

const LegacyStyles = lazy(async () => {
  const { default: css } = await import("./styles/legacy.css?inline");
  return { default: () => <style>{css}</style> };
});

const WorkspaceShell = lazy(async () => ({
  default: (await import("./shell/WorkspaceShell")).WorkspaceShell,
}));

function EditionEntry() {
  const { prefs } = useWorkspaceAppearance();
  const { t } = useTranslation("shell");
  const loading = <LoadingBar label={t("config.loading")} />;
  if (!prefs) return loading;
  return (
    <Suspense fallback={loading}>
      {prefs.webUi === "legacy" && <LegacyStyles />}
      <ConfigDraftProvider>
        <RealtimeProvider>
          <OnboardingProvider>
            <WorkspaceShell />
          </OnboardingProvider>
        </RealtimeProvider>
      </ConfigDraftProvider>
    </Suspense>
  );
}

export function App() {
  return (
    <NoticeProvider>
      <DesktopTitleBar />
      <AuthProvider>
        <ThemeProvider>
          <EditionEntry />
        </ThemeProvider>
      </AuthProvider>
    </NoticeProvider>
  );
}
