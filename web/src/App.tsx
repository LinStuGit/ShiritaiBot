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
import { WorkspaceWelcome } from "./components/WorkspaceWelcome";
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
  const { prefs, change } = useWorkspaceAppearance();
  const { t } = useTranslation("shell");
  const loading = <LoadingBar label={t("config.loading")} />;
  if (!prefs) return loading;
  if (prefs.webUi === "welcome") {
    return (
      <WorkspaceWelcome
        choose={async (edition) => {
          if ((await change("webUi", edition)) && edition === "legacy")
            localStorage.setItem("shiritaibot-mode", "console");
        }}
      />
    );
  }
  return (
    <Suspense fallback={loading}>
      {prefs.webUi === "legacy" && <LegacyStyles />}
      <ConfigDraftProvider>
        <RealtimeProvider>
          <WorkspaceShell />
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
