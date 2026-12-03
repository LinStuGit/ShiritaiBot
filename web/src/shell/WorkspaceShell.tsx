import { AppearanceSettings } from "../features/settings/AppearanceSettings";
import { dirtySettings } from "../providers/dirtySettings";
import { LoadingBar } from "../components/LoadingBar";
import { lazy, useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ApiError } from "../api/client";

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

import { desktop } from "../components/DesktopTitleBar";
import { SaveBar } from "../components/SaveBar";
import { SaveBar as ModernSaveBar } from "./SaveBar";
const UpdateDialog = lazy(async () => ({
  default: (await import("../components/UpdateDialog")).UpdateDialog,
}));
import { isNewer } from "../lib/version";
import { useHashRoute } from "../hooks/useHashRoute";
import { useNotice } from "../hooks/useNotice";

import { useAuth } from "../providers/AuthProvider";
import { useWorkspaceDraft } from "../providers/ConfigDraftProvider";
import type { Action } from "../pages/common";

const WorkspacePage = lazy(async () => ({
  default: (await import("../router/WorkspacePage")).WorkspacePage,
}));
const ModernWorkspace = lazy(async () => ({
  default: (await import("./ModernWorkspace")).ModernWorkspace,
}));
const ChatWorkspace = lazy(async () => ({
  default: (await import("../components/ChatWorkspace")).ChatWorkspace,
}));
const AppShell = lazy(async () => ({
  default: (await import("../components/AppShell")).AppShell,
}));
const LegacyPage = lazy(async () => ({
  default: (await import("../router/LegacyPage")).LegacyPage,
}));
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
    localStorage.getItem(MODE_KEY) === "console" ? "console" : "chat",
  );
  const [selectedSession, setSession] = useState("");
  useEffect(() => {
    function navigateFromWizard(e: Event) {
      setMode("console");
      legacyNavigate(workspaceRoute((e as CustomEvent<string>).detail).page);
    }
    window.addEventListener("onboarding:navigate", navigateFromWizard);
    return () =>
      window.removeEventListener("onboarding:navigate", navigateFromWizard);
  }, [legacyNavigate]);
  const session =
    modern && route.path === "chat" ? (route.session ?? "") : selectedSession;
  useEffect(() => {
    if (!modern || location.hash !== hash) return;
    const canonical =
      "#/" +
      (route.path === "chat" ? chatPath(session) : route.path) +
      (route.settings && (route.field || route.view)
        ? "?" + hash.split("?")[1]
        : "");
    if (hash !== canonical) {
      history.replaceState(history.state, "", canonical);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
  }, [modern, hash, route.path, session]);
  const selectSession = useCallback(
    (id: string) => {
      setSession(id);
      if (modern && route.path === "chat") {
        location.hash = "/" + chatPath(id);
      }
    },
    [modern, route.path],
  );
  const [drafts, setDrafts] = useState<string[]>([]);
  const queryClient = useQueryClient();

  useEffect(() => {
    localStorage.setItem(MODE_KEY, mode);
  }, [mode]);

  useEffect(() => {
    if (modern && route.path === "chat") setSession(route.session ?? "");
  }, [modern, route.path, route.session]);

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
    session,
    onSelectSession: selectSession,
    onCreateSession: startConversation,
    onForgetSession: (id) =>
      setDrafts((prev) => prev.filter((item) => item !== id)),
    draftSessions: drafts,
    onOpenSettings: () => openConsole("settings"),
    setup:
      desktop && savedSettings && (!session || session.startsWith("web:")) ? (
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
  const pageProps = {
    page,
    session: session || "web:owner",
    drafts,
    navigate,
    act,
  };
  const content = modern ? (
    <WorkspacePage {...pageProps} route={route} />
  ) : (
    <LegacyPage {...pageProps} setSession={setSession} />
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
            <ModernSaveBar
              visible={draft.dirty}
              busy={saving}
              onDiscard={draft.discard}
              onSave={() => void save()}
            />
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
          {route.path === "settings/appearance"
            ? appearance
            : page !== "chat" && content}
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
