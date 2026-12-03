import { tx } from "../i18n";
import { WorkspaceUI, IconButton } from "../ui/workspace";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  CloudDownload,
  LogOut,
  Monitor,
  Moon,
  RotateCw,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { ChatWorkspace, type ChatWorkspaceProps } from "./ChatWorkspace";
import { desktop } from "./DesktopTitleBar";
import {
  chatPath,
  features,
  settingsGroups,
  workspaceRoute,
} from "../router/workspaceNavigation";
import type { Theme } from "../hooks/useAppearance";
import { useQueryClient } from "@tanstack/react-query";
import type { WebChat } from "../api/types";
import { sessionTitle } from "../lib/sessions";

interface Props {
  chat: ChatWorkspaceProps;
  route: ReturnType<typeof workspaceRoute>;
  children: ReactNode;
  theme: Theme;
  dirtyGroups: ReadonlySet<string>;
  onTheme: (theme: Theme) => void;
  online: boolean;
  version: string;
  pending: number;
  restartDisabled: boolean;
  onRestart: () => void;
  onUpdate: () => void;
  onLogout: () => void;
  onSave?: () => void;
}
export function UnifiedWorkspace({
  chat,
  route,
  children,
  theme,
  onTheme,
  dirtyGroups,
  online,
  version,
  pending,
  restartDisabled,
  onRestart,
  onUpdate,
  onLogout,
  onSave,
}: Props) {
  const { t } = useTranslation("shell");
  const [collapsed, collapse] = useState(false);
  const [query, search] = useState("");
  const cache = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const last = useRef("chat");
  useEffect(() => {
    if (!route.settings)
      last.current = route.session ? chatPath(route.session) : route.path;
  }, [route.path, route.settings, route.session]);
  const go = (path: string) => {
    location.hash = "/" + path;
    dialog.current?.close();
  };
  function openSearch() {
    search("");
    dialog.current?.showModal();
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        (!e.ctrlKey && !e.metaKey) ||
        document.querySelector(
          'dialog[open], [role="dialog"][data-state="open"]',
        )
      )
        return;
      if (e.key === "k") {
        e.preventDefault();
        openSearch();
      }
      if (e.key === ",") {
        e.preventDefault();
        go("settings/general");
      }
      if (e.key === "s" && onSave) {
        e.preventDefault();
        onSave();
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [onSave]);
  const label = (page: string, alias?: string) =>
    alias
      ? tx("shell:workspace." + alias)
      : ["mcp", "skills"].includes(page)
        ? tx("shell:capabilities." + page)
        : tx("shell:pages." + page + ".label");
  const entries = route.group?.entries ?? [];
  const ThemeIcon = { light: Sun, dark: Moon, system: Monitor }[theme];
  const groups = route.settings ? settingsGroups : features;
  const term = query.trim().toLocaleLowerCase();
  const threads = cache.getQueryData<WebChat[]>(["web-chats"]) ?? [];
  const matches = [
    ...[...features, ...settingsGroups].flatMap((g) =>
      g.entries.map(([path, page, alias]) => ({
        id: path,
        name:
          tx("shell:workspace." + g.id) +
          (g.entries.length > 1 ? " · " + label(page, alias) : ""),
        action: () => go(path),
      })),
    ),
    ...threads.map((row) => ({
      id: row.id,
      name: row.title || sessionTitle(row.id),
      action: () => {
        chat.onSelectSession(row.id);
        go(chatPath(row.id));
      },
    })),
  ].filter((row) => row.name.toLocaleLowerCase().includes(term));
  return (
    <WorkspaceUI>
      <ChatWorkspace
        {...chat}
        workspace={{
          path: route.path,
          settings: route.settings,
          title: route.group
            ? tx("shell:workspace." + route.group.id)
            : undefined,
          collapsed,
          toggle: () => collapse((v) => !v),
          onChat: (id) => go(chatPath(id)),
          brandAction: (
            <button
              className="ws-icon"
              title={t("workspace.find")}
              onClick={openSearch}
            >
              <Search size={16} />
            </button>
          ),
          back: (
            <button
              className="ws-back"
              title={t("workspace.back")}
              onClick={() => go(last.current)}
            >
              <ArrowLeft size={16} />
              <span>{t("workspace.back")}</span>
            </button>
          ),
          links: (
            <nav className="ws-links">
              {groups.map(({ id, icon: Icon, entries }) => (
                <button
                  key={id}
                  title={tx("shell:workspace." + id)}
                  aria-current={route.group?.id === id ? "page" : undefined}
                  onClick={() => go(entries[0][0])}
                >
                  <Icon size={17} />
                  <span>{tx("shell:workspace." + id)}</span>
                  {dirtyGroups.has(id) && (
                    <i
                      className="dirty-marker"
                      role="img"
                      aria-label={t("config.unsaved")}
                    />
                  )}
                  {id === "monitor" && pending > 0 && <small>{pending}</small>}
                </button>
              ))}
            </nav>
          ),
          footer: (
            <div className="ws-status">
              <span
                className={"dot " + (online ? "on" : "")}
                title={t(online ? "status.online" : "status.offline")}
              />
              <small>{version}</small>
              <div className="ws-tools">
                <button
                  title={tx("shell:workspace." + theme)}
                  onClick={() =>
                    onTheme(
                      theme === "light"
                        ? "dark"
                        : theme === "dark"
                          ? "system"
                          : "light",
                    )
                  }
                >
                  <ThemeIcon />
                </button>
                <button
                  title={t("pages.settings.label")}
                  onClick={() => go("settings/general")}
                >
                  <Settings />
                </button>
                {!desktop && (
                  <button
                    disabled={restartDisabled}
                    title={t("restart.label")}
                    onClick={onRestart}
                  >
                    <RotateCw />
                  </button>
                )}
                <button title={t("header.checkUpdate")} onClick={onUpdate}>
                  <CloudDownload />
                </button>
                {!desktop && (
                  <button title={t("header.logout")} onClick={onLogout}>
                    <LogOut />
                  </button>
                )}
              </div>
            </div>
          ),
          actions:
            route.group?.id === "library" ? (
              <IconButton
                label={t("workspace.storage")}
                onClick={() =>
                  go(
                    route.page === "memory"
                      ? "settings/storage"
                      : "settings/" + route.page,
                  )
                }
              >
                <Settings size={16} />
              </IconButton>
            ) : null,
          content: (
            <>
              {entries.length > 1 && (
                <nav className="ws-tabs">
                  {entries.map(([path, id, alias]) => (
                    <button
                      key={path}
                      aria-current={path === route.path ? "page" : undefined}
                      onClick={() => go(path)}
                    >
                      {label(id, alias)}
                    </button>
                  ))}
                </nav>
              )}
              {children}
            </>
          ),
        }}
      />
      <dialog
        ref={dialog}
        className="ws-search"
        aria-label={t("workspace.find")}
      >
        <input
          type="search"
          autoFocus
          aria-label={t("workspace.find")}
          placeholder={t("workspace.find")}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {matches.map((row) => (
          <button key={row.id} onClick={row.action}>
            {row.name}
          </button>
        ))}
        {!matches.length && <p>{t("workspace.noResults")}</p>}
      </dialog>
    </WorkspaceUI>
  );
}
