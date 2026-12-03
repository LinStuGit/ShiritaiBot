import { AppearanceSettings } from "../features/settings/AppearanceSettings";
import { dirtySettings } from "../providers/dirtySettings";
import { LoadingBar } from "../components/LoadingBar";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError } from "../api/client";
import { AppShell } from "../components/AppShell";
import { ModernWorkspace } from "./ModernWorkspace";
import { useWorkspaceAppearance } from "../providers/ThemeProvider";
import type { Edition } from "../hooks/useAppearance";
import {
  chatPath,
  workspaceRoute,
  pathForPage,
} from "../router/workspaceNavigation";
import type { ChatWorkspaceProps } from "../components/ChatWorkspace";
import { PageTabs } from "../components/PageTabs";
import { CAPABILITY_TABS, type PageId } from "../navigation";
import { FirstRunChecklist } from "../components/FirstRunChecklist";
import { ChatWorkspace } from "../components/ChatWorkspace";
import { desktop } from "../components/DesktopTitleBar";
import { SaveBar } from "../components/SaveBar";
import { SaveBar as ModernSaveBar } from "./SaveBar";
import { UpdateDialog } from "../components/UpdateDialog";
import { isNewer } from "../lib/version";
import { useHashRoute } from "../hooks/useHashRoute";
import { useNotice } from "../hooks/useNotice";
import {
  SettingsFields,
  SettingSection,
} from "../features/settings/SettingsFields";
import { MEMORY_FIELDS } from "../config/schema";
import { WorkspacePage } from "../router/WorkspacePage";
import { useAuth } from "../providers/AuthProvider";
import { useWorkspaceDraft } from "../providers/ConfigDraftProvider";
import type { Action } from "../pages/common";

const MODE_KEY = "shiritaibot-mode";

export function WorkspaceShell() {
  const { client, logout } = useAuth();
  const [legacyPage, legacyNavigate, hash] = useHashRoute();
  const route = workspaceRoute(hash);
  const { succeed, fail, warn, dismiss } = useNotice();
  const { prefs, change } = useWorkspaceAppearance();
  const modern = prefs?.webUi !== "legacy";
  const page = modern ? route.page : legacyPage;
  function navigate(id: PageId) {
    if (modern) location.hash = "/" + pathForPage(id);
    else legacyNavigate(id);
  }
  const capability = CAPABILITY_TABS.find((tab) => tab.id === page);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [restartInstance, setRestartInstance] = useState<string | null>(null);
  const [updateOpen, setUpdateOpen] = useState(false);
  const [mode, setMode] = useState<"console" | "chat">(() =>
    localStorage.getItem(MODE_KEY) === "console"
      ? "console"
      : desktop || localStorage.getItem(MODE_KEY) === "chat"
        ? "chat"
        : "console",
  );
  const [selectedSession, setSession] = useState(
    () => sessionStorage.getItem("shiritaibot-chat-session") || "web:owner",
  );
  const session = (modern && route.session) || selectedSession;
  useEffect(() => {
    if (!modern || location.hash !== hash) return;
    const canonical =
      "#/" + (route.path === "chat" ? chatPath(session) : route.path);
    if (hash !== canonical) {
      history.replaceState(history.state, "", canonical);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
  }, [modern, hash, route.path, session]);
  const selectSession = useCallback(
    (id: string) => {
      setSession(id);
      if (modern && route.session && route.session !== id) {
        location.hash = "/" + chatPath(id);
      }
    },
    [modern, route.session],
  );
  const [drafts, setDrafts] = useState<string[]>([]);
  const queryClient = useQueryClient();

  useEffect(() => {
    localStorage.setItem(MODE_KEY, mode);
  }, [mode]);

  useEffect(() => {
    if (modern && route.session) setSession(route.session);
  }, [modern, route.session]);

  useEffect(() => {
    sessionStorage.setItem("shiritaibot-chat-session", session);
  }, [session]);

  const startConversation = useCallback(
    (id: string) => {
      setDrafts((previous) => [...previous, id]);
      selectSession(id);
    },
    [selectSession],
  );

  const draft = useWorkspaceDraft();
  const savedSettings = draft.saved?.settings;
  const { t } = useTranslation(["shell", "common", "settings"]);
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => client.health(),
    refetchInterval: restarting ? 1000 : 10000,
    retry: restarting ? false : 3,
  });
  // Background check follows the deployment mode; failures stay silent here.
  const updateCheck = useQuery({
    queryKey: ["update", "check", health.data?.instance_id],
    queryFn: async () => {
      const status = await client.updateStatus();
      if (status.mode === "git") {
        if (!status.available) return false;
        const { commit } = await client.updatePreview();
        return Boolean(
          commit && status.current.sha && commit.sha !== status.current.sha,
        );
      }
      const latest = await client.updateReleases(1, 1, false);
      const release = latest?.items?.[0];
      return Boolean(
        release && status?.current && isNewer(release, status.current),
      );
    },
    enabled: !desktop && health.isSuccess && !restarting,
    staleTime: 30 * 60 * 1000,
    refetchInterval: 6 * 60 * 60 * 1000,
    retry: false,
  });
  const approvals = useQuery({
    queryKey: ["records", "approval"],
    queryFn: () => client.records("approval"),
    refetchInterval: 4000,
  });

  // Surface transport/auth failures instead of silently showing empty pages.
  const queryError =
    draft.error ??
    (health.error instanceof Error ? health.error : null) ??
    (client && health.isError ? new Error(t("common:errors.offline")) : null);
  useEffect(() => {
    if (!queryError || restarting) return;
    // By status, not message text: the message follows the interface language.
    if (queryError instanceof ApiError && queryError.status === 401) {
      logout();
    }
    fail(queryError.message);
  }, [queryError, restarting, fail, logout]);

  useEffect(() => {
    if (
      !restartInstance ||
      !health.data?.instance_id ||
      health.data.instance_id === restartInstance
    )
      return;
    setRestarting(false);
    setRestartInstance(null);
    succeed(t("restart.done"));
    void queryClient.invalidateQueries();
  }, [restartInstance, health.data?.instance_id, queryClient, succeed, t]);

  useEffect(() => {
    if (!restarting) return;
    const timer = setTimeout(() => {
      setRestarting(false);
      setRestartInstance(null);
      fail(t("restart.timeout"));
    }, 60000);
    return () => clearTimeout(timer);
  }, [restarting, fail, t]);

  const pending = (approvals.data ?? []).filter(
    (row) => row.status === "pending" && row.reviewer !== "model",
  ).length;

  const act: Action = useCallback(
    async (work, successText) => {
      setBusy(true);
      try {
        const result = await work();
        if (successText !== "") {
          succeed(
            successText ??
              (result &&
              typeof result === "object" &&
              "text" in result &&
              typeof (result as { text?: unknown }).text === "string"
                ? String((result as { text: string }).text).slice(0, 500)
                : t("common:done")),
          );
        }
        await queryClient.invalidateQueries();
      } catch (error) {
        fail(error instanceof Error ? error.message : String(error));
      } finally {
        setBusy(false);
      }
    },
    [queryClient, succeed, fail, t],
  );

  async function save() {
    setSaving(true);
    try {
      const result = await draft.save();
      const warnings = result?.warnings ?? [];
      if (warnings.length) {
        warn(
          t("config.savedWithWarnings", {
            warnings: warnings.join(t("common:listSeparator")),
          }),
        );
      } else {
        succeed(t("config.saved"));
      }
      await queryClient.invalidateQueries({ queryKey: ["health"] });
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  async function restart() {
    if (!client || restarting || busy || saving || draft.dirty) return;
    dismiss();
    setRestarting(true);
    try {
      const result = await client.restart();
      setRestartInstance(result.instance_id);
    } catch (error) {
      setRestarting(false);
      fail(error instanceof Error ? error.message : String(error));
    }
  }

  const startUpdateRestart = useCallback(() => {
    dismiss();
    setRestarting(true);
    setRestartInstance(health.data?.instance_id ?? null);
  }, [dismiss, health.data?.instance_id]);

  if (!prefs) return <LoadingBar label={t("config.loading")} />;
  async function chooseEdition(value: Edition) {
    if (!(await change("webUi", value))) return;
    if (value === "legacy") {
      setMode("console");
      legacyNavigate(page === "chat" ? "overview" : page);
    } else if (!modern) location.hash = "/" + pathForPage(page);
  }
  function openConsole(id: PageId) {
    if (!modern) setMode("console");
    navigate(id);
  }
  const chat: ChatWorkspaceProps = {
    client,
    act,
    assistantName: draft.config?.assistant_name ?? "ShiritaiBot",
    session,
    onSelectSession: selectSession,
    onCreateSession: startConversation,
    onForgetSession: (id) =>
      setDrafts((prev) => prev.filter((item) => item !== id)),
    draftSessions: drafts,
    onOpenSettings: () => openConsole("settings"),
    setup:
      desktop && savedSettings && session.startsWith("web:") ? (
        <FirstRunChecklist
          config={savedSettings}
          compact
          onNavigate={openConsole}
        />
      ) : undefined,
  };
  if (!modern && mode === "chat") return <ChatWorkspace {...chat} />;
  const appearance = modern ? (
    <AppearanceSettings
      theme={prefs.theme}
      onTheme={(v) => void change("theme", v)}
      onEdition={(v) => void chooseEdition(v)}
    />
  ) : (
    <section className="panel ws-appearance">
      <label>
        {t("workspace.edition")}
        <select
          value={modern ? "modern" : "legacy"}
          onChange={(e) => void chooseEdition(e.target.value as Edition)}
        >
          <option value="modern">{t("workspace.modern")}</option>
          <option value="legacy">{t("workspace.legacy")}</option>
        </select>
      </label>
      <p className="muted">{t("workspace.retirement")}</p>
    </section>
  );
  const content = (
    <WorkspacePage
      page={page}
      modern={modern}
      route={route}
      session={session}
      drafts={drafts}
      navigate={navigate}
      setSession={setSession}
      act={act}
    />
  );
  const overlays = (
    <>
      {" "}
      {updateOpen && (
        <UpdateDialog
          client={client}
          onClose={() => setUpdateOpen(false)}
          onRestarting={startUpdateRestart}
          restarting={restarting}
          blockedReason={
            draft.dirty
              ? t("config.unsaved")
              : busy || saving
                ? t("busy.wait")
                : null
          }
        />
      )}
      {!modern && draft.dirty && (
        <SaveBar
          busy={saving}
          onSave={() => void save()}
          onDiscard={draft.discard}
        />
      )}
    </>
  );
  if (modern)
    return (
      <>
        <ModernWorkspace
          saveBar={
            draft.dirty && (
              <ModernSaveBar
                busy={saving}
                onDiscard={draft.discard}
                onSave={() => void save()}
              />
            )
          }
          chat={chat}
          route={route}
          dirtyGroups={dirtySettings(draft.config, savedSettings)}
          theme={prefs.theme}
          onTheme={(v) => void change("theme", v)}
          online={health.isSuccess && !restarting}
          version={health.data?.version ? "v" + health.data.version : ""}
          pending={pending}
          restarting={restarting}
          updateAvailable={updateCheck.data === true}
          restartDisabled={
            busy ||
            saving ||
            draft.dirty ||
            restarting ||
            !health.isSuccess ||
            health.data?.restart_available === false
          }
          onRestart={() => void restart()}
          onUpdate={() =>
            desktop ? desktop.action("releases") : setUpdateOpen(true)
          }
          onLogout={logout}
          onSave={draft.dirty && !saving ? () => void save() : undefined}
        >
          {busy && <LoadingBar label={t("busy.working")} />}
          {route.path === "settings/general" && appearance}
          {page !== "chat" && content}
          {route.path === "settings/storage" && draft.config && (
            <SettingSection title={t("settings:sections.memory")}>
              <SettingsFields
                value={draft.config.memory}
                fields={MEMORY_FIELDS}
                onChange={(memory) => {
                  if (draft.config) draft.update({ ...draft.config, memory });
                }}
              />
            </SettingSection>
          )}
        </ModernWorkspace>
        {overlays}
      </>
    );
  return (
    <AppShell
      page={page}
      onNavigate={navigate}
      pendingApprovals={pending}
      online={health.isSuccess && !restarting}
      version={health.data?.version ? "v" + health.data.version : ""}
      onOpenChat={() => setMode("chat")}
      onRestart={() => void restart()}
      restarting={restarting}
      restartDisabled={
        busy ||
        saving ||
        draft.dirty ||
        !health.isSuccess ||
        health.data?.restart_available === false
      }
      restartHint={
        draft.dirty
          ? t("config.unsaved")
          : health.data?.restart_available === false
            ? t("restart.unsupported")
            : t("restart.hint")
      }
      onCheckUpdate={
        desktop ? () => desktop?.action("releases") : () => setUpdateOpen(true)
      }
      updateAvailable={updateCheck.data === true}
      onLogout={logout}
    >
      {busy && <LoadingBar label={t("busy.working")} />}
      {page === "settings" && appearance}
      {capability ? (
        <>
          <PageTabs
            tabs={CAPABILITY_TABS.map(({ id }) => ({
              id,
              label: t(`capabilities.${id}`),
            }))}
            active={capability.id}
            onSelect={navigate}
            prefix="capability"
            label={t("pages.approvals.label")}
          />
          {CAPABILITY_TABS.map(({ id }) => (
            <div
              key={id}
              role="tabpanel"
              id={`capability-panel-${id}`}
              aria-labelledby={`capability-tab-${id}`}
              hidden={page !== id}
            >
              {page === id && content}
            </div>
          ))}
        </>
      ) : (
        content
      )}
      {overlays}
    </AppShell>
  );
}
