import { NoticeProvider } from "./hooks/useNotice";
import { DesktopTitleBar } from "./components/DesktopTitleBar";
import { AuthProvider } from "./providers/AuthProvider";
import { RealtimeProvider } from "./providers/RealtimeProvider";
import { ThemeProvider } from "./providers/ThemeProvider";
import { ConfigDraftProvider } from "./providers/ConfigDraftProvider";
import { WorkspaceShell } from "./shell/WorkspaceShell";

export function App() {
  return (
    <NoticeProvider>
      <DesktopTitleBar />
      <AuthProvider>
        <ThemeProvider>
          <ConfigDraftProvider>
            <RealtimeProvider>
              <WorkspaceShell />
            </RealtimeProvider>
          </ConfigDraftProvider>
        </ThemeProvider>
      </AuthProvider>
    </NoticeProvider>
  );
}
