import { ChannelSettings } from "../features/settings/channels/ChannelSettings";
import { SubagentSettings } from "../features/settings/SubagentSettings";
import { AdaptersPage } from "../pages/AdaptersPage";
import { ApprovalsPage } from "../pages/ApprovalsPage";
import { ChatPage } from "../pages/ChatPage";
import { EventsPage } from "../pages/EventsPage";
import { LogsPage } from "../pages/LogsPage";
import { McpSettings } from "../features/settings/McpSettings";
import { McpPage } from "../pages/McpPage";
import { KnowledgePage } from "../pages/KnowledgePage";
import { MemesPage } from "../pages/MemesPage";
import { MemoryPage } from "../pages/MemoryPage";
import { ModelsPage } from "../pages/ModelsPage";
import { OverviewPage } from "../pages/OverviewPage";
import { PluginSettings } from "../features/settings/plugins/PluginSettings";
import { PluginsPage } from "../pages/PluginsPage";
import { RoutinePage } from "../pages/RoutinePage";
import { MonitorOverview } from "../features/monitor/MonitorOverview";
import { MonitorView } from "../features/monitor/MonitorView";
import { RoutinesView } from "../features/routines/RoutinesView";
import { MemoryBrowser } from "../features/library/memory/MemoryBrowser";
import { MemoryStorage } from "../features/settings/storage/MemoryStorage";
import { KnowledgeStorage } from "../features/settings/storage/KnowledgeStorage";
import { MemeStorage } from "../features/settings/storage/MemeStorage";
import { MemeGallery } from "../features/library/memes/MemeGallery";
import { KnowledgeBrowser } from "../features/library/knowledge/KnowledgeBrowser";
import { SettingsPage } from "../pages/SettingsPage";
import { GeneralSettings } from "../features/settings/GeneralSettings";
import { SearchSettings } from "../features/settings/SearchSettings";
import { PersonaSettings } from "../features/settings/persona/PersonaSettings";
import { SkillSettings } from "../features/settings/SkillSettings";
import { SkillsPage } from "../pages/SkillsPage";
import { SubagentsPage } from "../pages/SubagentsPage";
import type { Action } from "../pages/common";

import { useTranslation } from "react-i18next";
import { LoadingBar } from "../components/LoadingBar";
import { desktop } from "../components/DesktopTitleBar";
import { useAuth } from "../providers/AuthProvider";
import { useWorkspaceDraft } from "../providers/ConfigDraftProvider";
import type { workspaceRoute } from "./workspaceNavigation";
import type { PageId } from "../navigation";

export function WorkspacePage({
  page,
  modern,
  route,
  session,
  drafts,
  navigate,
  setSession,
  act,
}: {
  page: PageId;
  modern: boolean;
  route: ReturnType<typeof workspaceRoute>;
  session: string;
  drafts: string[];
  navigate: (page: PageId) => void;
  setSession: (session: string) => void;
  act: Action;
}) {
  const { client: api } = useAuth();
  const draft = useWorkspaceDraft();
  const savedSettings = draft.saved?.settings;
  const { t } = useTranslation("shell");
  if (modern && route.path === "monitor/overview")
    return (
      <MonitorOverview
        client={api}
        act={act}
        onNavigate={navigate}
        config={savedSettings}
      />
    );
  if (modern && route.group?.id === "monitor")
    return <MonitorView page={page} client={api} act={act} />;
  if (modern && route.path === "library/memory")
    return <MemoryBrowser client={api} />;
  if (modern && page === "routine")
    return <RoutinesView client={api} act={act} />;
  if (!draft.config) {
    return draft.loading ? <LoadingBar label={t("config.loading")} /> : null;
  }
  const configProps = {
    client: api,
    act,
    config: draft.config,
    setConfig: draft.update,
    section: modern
      ? route.settings
        ? ("settings" as const)
        : ("data" as const)
      : undefined,
  };
  switch (page) {
    case "overview":
      return (
        <OverviewPage
          client={api}
          act={act}
          onNavigate={navigate}
          setupConfig={desktop ? undefined : savedSettings}
        />
      );
    case "chat":
      return (
        <ChatPage
          client={api}
          act={act}
          assistantName={draft.config.assistant_name}
          session={session}
          onSelectSession={setSession}
        />
      );
    case "events":
      return <EventsPage client={api} act={act} />;
    case "routine":
      return <RoutinePage client={api} act={act} />;
    case "memory":
      if (modern)
        return (
          <MemoryStorage
            {...configProps}
            currentSession={session}
            draftSessions={drafts}
          />
        );
      return (
        <MemoryPage
          {...configProps}
          currentSession={session}
          draftSessions={drafts}
        />
      );
    case "memes":
      if (modern)
        return route.settings ? (
          <MemeStorage {...configProps} />
        ) : (
          <MemeGallery
            client={api}
            act={act}
            categories={(savedSettings ?? draft.config).meme.categories}
          />
        );
      return <MemesPage {...configProps} />;
    case "knowledge":
      if (modern)
        return route.settings ? (
          <KnowledgeStorage
            {...configProps}
            currentSession={session}
            draftSessions={drafts}
          />
        ) : (
          <KnowledgeBrowser
            client={api}
            act={act}
            limit={
              savedSettings?.knowledge.max_file_mb ??
              draft.config.knowledge.max_file_mb
            }
          />
        );
      return (
        <KnowledgePage
          {...configProps}
          currentSession={session}
          draftSessions={drafts}
        />
      );
    case "logs":
      return <LogsPage client={api} act={act} />;
    case "models":
      return <ModelsPage {...configProps} initialSession={session} />;
    case "adapters":
      if (modern) return <ChannelSettings {...configProps} />;
      return <AdaptersPage {...configProps} dirty={draft.dirty} />;
    case "subagents":
      if (modern) return <SubagentSettings {...configProps} />;
      return <SubagentsPage {...configProps} />;
    case "plugins":
      if (modern) return <PluginSettings {...configProps} />;
      return <PluginsPage {...configProps} />;
    case "skills":
      if (modern) return <SkillSettings {...configProps} />;
      return <SkillsPage {...configProps} />;
    case "mcp":
      if (modern) return <McpSettings {...configProps} />;
      return <McpPage {...configProps} />;
    case "approvals":
      return (
        <ApprovalsPage
          {...configProps}
          saved={draft.saved}
          initialSession={session}
        />
      );
    case "settings":
      if (modern) {
        if (route.path === "settings/persona")
          return <PersonaSettings {...configProps} />;
        if (route.path === "settings/search")
          return <SearchSettings {...configProps} />;
        return (
          <GeneralSettings
            {...configProps}
            dirty={draft.dirty}
            revision={draft.saved?.revision}
          />
        );
      }
      return (
        <SettingsPage
          {...configProps}
          dirty={draft.dirty}
          revision={draft.saved?.revision}
        />
      );
    default:
      return null;
  }
}
