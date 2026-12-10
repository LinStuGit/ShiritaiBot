import { LoadingBar } from "./LoadingBar";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  Circle,
  CircleAlert,
  LoaderCircle,
  Menu,
  SkipForward,
} from "lucide-react";
import type { ApiClient } from "../api/client";
import type { HistoryMessage } from "../api/types";
import { AgentTimeline } from "./AgentTimeline";
import { ApprovalCard } from "./ApprovalCard";
import { BrandWordmark } from "./BrandWordmark";
import { ChatComposer } from "./ChatComposer";
import { NewChatComposer } from "../features/chat/NewChatComposer";
import { ReadOnlyComposer } from "../features/chat/ReadOnlyComposer";
import { useThreadDirectory } from "../features/chat/threadDirectory";
import { ChatSidebar } from "./ChatSidebar";
import { useChatOutbox } from "../hooks/useChatOutbox";
import { QueryErrorNotice } from "./QueryErrorNotice";
import type { Action } from "../pages/common";
import { sessionTitle } from "../lib/sessions";
import i18n from "../i18n";

const planIcons = {
  pending: Circle,
  in_progress: LoaderCircle,
  completed: Check,
  blocked: CircleAlert,
  skipped: SkipForward,
};

export interface ChatWorkspaceProps {
  client: ApiClient;
  act: Action;
  session: string;
  onSelectSession: (id: string) => void;
  onCreateSession: (id: string) => void;
  onForgetSession: (id: string) => void;
  draftSessions: string[];
  onOpenSettings: () => void;
}

export function ChatWorkspace({
  client,
  act,
  session,
  onSelectSession,
  onCreateSession,
  onForgetSession,
  draftSessions,
  onOpenSettings,
}: ChatWorkspaceProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [newChatKey, setNewChatKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const directory = useThreadDirectory(client, draftSessions, session);
  const { chats: webChats, titles, groups, running } = directory;
  const history = useQuery({
    queryKey: ["history", session],
    queryFn: () => client.history(session),
    enabled: Boolean(session),
    refetchInterval: 2500,
  });
  const { data: plan } = useQuery({
    queryKey: ["task-plan", session],
    queryFn: () => client.taskPlan(session),
    enabled: Boolean(session),
    refetchInterval: 10000,
  });
  const { data: preview } = useQuery<HistoryMessage | null>({
    queryKey: ["chat-reply", session],
    enabled: false,
  });
  const liveReply =
    preview &&
    !history.data?.some((row) => row._stream_id === preview._stream_id)
      ? preview
      : null;
  useEffect(() => {
    if (
      !webChats.data ||
      !session.startsWith("web:") ||
      draftSessions.includes(session) ||
      webChats.data.some((row) => row.id === session)
    )
      return;
    const fallback =
      webChats.data.find((row) => row.pinned) ?? webChats.data[0];
    onSelectSession(fallback?.id ?? "");
  }, [webChats.data, session, draftSessions, onSelectSession]);
  const pending = new Set(directory.pending.map((row) => row.scope));
  const current = directory.pending.filter((row) => row.scope === session);
  const { pending: outgoing, send } = useChatOutbox(
    client,
    act,
    session,
    history.data,
  );
  const waiting =
    outgoing.some((row) => !row.sendFailed) || running.has(session);
  const empty =
    (!session || history.data?.length === 0) &&
    !outgoing.length &&
    !current.length &&
    !liveReply &&
    !waiting;

  useEffect(() => {
    stickRef.current = true;
    const scroll = scrollRef.current;
    const stream = streamRef.current;
    if (!scroll || !stream) return;
    const observer = new ResizeObserver(() => {
      if (stickRef.current && !empty) scroll.scrollTop = scroll.scrollHeight;
    });
    observer.observe(stream);
    return () => observer.disconnect();
  }, [session, empty]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || !stickRef.current || empty) return;
    element.scrollTop = element.scrollHeight;
  }, [history.data, current.length, session, outgoing.length, waiting, empty]);

  function resolve(id: string, allow: boolean) {
    setBusy(true);
    void act(
      () => client.resolveApproval(id, allow),
      allow
        ? i18n.t("chat:workspace.allowed")
        : i18n.t("chat:workspace.denied"),
    ).finally(() => setBusy(false));
  }

  function select(id: string) {
    onSelectSession(id);
    setDrawerOpen(false);
  }

  return (
    <div className={"chat-workspace" + (drawerOpen ? " drawer-open" : "")}>
      <ChatSidebar
        groups={groups}
        selected={session}
        running={running}
        pending={pending}
        onSelect={select}
        onUpdate={directory.update}
        onDelete={async (id) => {
          await directory.remove(id);
          onForgetSession(id);
        }}
        onSettings={onOpenSettings}
        onNew={() => {
          setNewChatKey((key) => key + 1);
          select("");
        }}
      />
      <main className="chat-main">
        <header className="chat-header">
          <button
            type="button"
            aria-label={i18n.t("chat:workspace.sessions")}
            className="icon-button chat-menu"
            onClick={() => setDrawerOpen((open) => !open)}
          >
            <Menu size={18} aria-hidden="true" />
          </button>
          <h1>
            {titles.get(session)?.title ??
              (!session || session.startsWith("web:")
                ? i18n.t("chat:workspace.newChat")
                : sessionTitle(session))}
          </h1>
        </header>
        <div
          className="chat-scroll"
          ref={scrollRef}
          onScroll={(event) => {
            const element = event.currentTarget;
            stickRef.current =
              element.scrollHeight - element.scrollTop - element.clientHeight <
              80;
          }}
        >
          <div className="chat-stream" key={session} ref={streamRef}>
            {webChats.error && (
              <QueryErrorNotice
                message={i18n.t("chat:workspace.webChatsFailed", {
                  error: webChats.error.message,
                })}
              />
            )}
            {session && history.isPending && !outgoing.length && (
              <LoadingBar label={i18n.t("chat:workspace.loading")} />
            )}
            {history.error && (
              <QueryErrorNotice
                message={i18n.t("chat:workspace.historyFailed", {
                  error: history.error.message,
                })}
              />
            )}
            {empty && (
              <div className="chat-empty">
                <div className="chat-greeting">
                  {session.startsWith("group:") ? (
                    <p>{i18n.t("chat:workspace.emptyGroupHistory")}</p>
                  ) : (
                    <>
                      <h2>
                        Hi I'm <BrandWordmark />
                      </h2>
                      <p>{i18n.t("chat:workspace.greeting")}</p>
                    </>
                  )}
                </div>
              </div>
            )}
            <AgentTimeline
              client={client}
              history={[
                ...(history.data ?? []),
                ...outgoing,
                ...(liveReply ? [liveReply] : []),
              ]}
            />
            {current.map((row) => (
              <ApprovalCard
                key={row.id}
                approval={row}
                busy={busy}
                onResolve={(allow) => resolve(row.id, allow)}
              />
            ))}
            {!!plan?.length && (
              <section
                className="chat-task-plan"
                aria-label={i18n.t("chat:plan.title")}
              >
                <div className="chat-task-plan-header">
                  <strong>{i18n.t("chat:plan.title")}</strong>
                  <progress
                    max={plan.length}
                    value={
                      plan.filter(
                        ({ status }) =>
                          status === "completed" || status === "skipped",
                      ).length
                    }
                    aria-label={i18n.t("chat:plan.progress")}
                  />
                </div>
                <ul>
                  {plan.map(({ id, title, status, active_form }) => {
                    const Icon = planIcons[status];
                    return (
                      <li key={id} data-status={status}>
                        <Icon
                          size={15}
                          role="img"
                          aria-label={i18n.t(`chat:plan.${status}`)}
                        />
                        <span>
                          {status === "in_progress" ? active_form : title}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            {waiting && !liveReply && (
              <div
                className="chat-loading"
                role="status"
                aria-label={i18n.t("chat:workspace.replying")}
              >
                <LoadingBar compact label={i18n.t("chat:workspace.waiting")} />
              </div>
            )}
          </div>
        </div>
        {!session ? (
          <NewChatComposer
            key={newChatKey}
            client={client}
            act={act}
            onCreateSession={onCreateSession}
          />
        ) : session.startsWith("web:") ? (
          <ChatComposer
            key={session}
            onSend={(message, attachments) => {
              stickRef.current = true;
              send(message, attachments);
            }}
            client={client}
            act={act}
            session={session}
            running={running.has(session)}
          />
        ) : (
          <ReadOnlyComposer
            key={session}
            client={client}
            session={session}
            groupEnabled={directory.groupEnabled}
          />
        )}
      </main>
    </div>
  );
}
