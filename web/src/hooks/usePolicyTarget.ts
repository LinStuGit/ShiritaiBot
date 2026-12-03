import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ConfigSnapshot,
  SessionPolicy,
  ToolInfo,
  ToolPermission,
  ToolPolicy,
} from "../api/types";
import { CONFIG_SNAPSHOT_KEY } from "./useConfigDraft";
import { adapterSessionId, sessionRole } from "../lib/sessions";
import { PERMISSIONS } from "../lib/permissions";
import type { ConfigPageProps } from "../pages/common";
import i18n from "../i18n";
const MAIN_SESSION = /^(web|private|group):[^\s]{1,200}$/;
export type Target =
  | "session"
  | "owner_default"
  | "private_default"
  | "group_default"
  | "proactive_default";

export function effectivePermission(tool?: ToolInfo) {
  if (!tool) return i18n.t("approvals:unavailable");
  if (tool.decision === "approve") return PERMISSIONS.manual;
  if (tool.decision === "deny" && tool.permission !== "deny")
    return i18n.t("approvals:unavailable");
  return (
    PERMISSIONS[tool.decision as ToolPermission] ?? i18n.t("approvals:unknown")
  );
}

export function usePolicyTarget({
  client,
  config,
  setConfig,
  saved,
  initialSession = "web:owner",
}: Pick<ConfigPageProps, "client" | "config" | "setConfig"> & {
  saved?: ConfigSnapshot;
  initialSession?: string;
}) {
  const [target, setTarget] = useState<Target>("session");
  const [session, setSession] = useState(
    MAIN_SESSION.test(initialSession) ? initialSession : "web:owner",
  );
  const queryClient = useQueryClient();
  const catalogSession = target === "session" ? session : "web:owner";
  const revision = saved?.revision;
  const catalog = useQuery({
    queryKey: ["tools", catalogSession, revision],
    queryFn: () => client.tools(catalogSession),
    refetchInterval: 10000,
  });
  const refreshingConfig = Boolean(
    revision && catalog.data?.revision && catalog.data.revision !== revision,
  );
  useEffect(() => {
    if (refreshingConfig)
      void queryClient.invalidateQueries({ queryKey: CONFIG_SNAPSHOT_KEY });
  }, [catalog.data?.revision, queryClient, refreshingConfig]);
  const effective =
    !catalog.isError && !refreshingConfig && catalog.data?.session === session
      ? catalog.data
      : undefined;
  const sessions = useQuery({
    queryKey: ["records", "session"],
    queryFn: () => client.records("session"),
  });
  const policy = config.policy;
  const savedConfig = saved?.settings ?? config;
  const dirtyPolicy =
    JSON.stringify(policy) !== JSON.stringify(savedConfig.policy);
  const row = sessions.data?.find((row) => row.id === session);
  const role = sessionRole(session);
  const owner =
    role === "feishu-private" && effective
      ? effective.active !== false
      : session.startsWith("web:") ||
        row?.owner ||
        savedConfig.adapters.some(
          (a) =>
            a.owner_id &&
            session === adapterSessionId(a, "private", a.owner_id),
        );
  const fallback = session.startsWith("group:")
    ? policy.group_default
    : owner
      ? policy.owner_default
      : policy.private_default;
  const profile: ToolPolicy | SessionPolicy =
    target === "session"
      ? (policy.sessions[session] ?? fallback)
      : policy[target];
  const forcedChat = target === "session" && role === "feishu-group";
  const mode = forcedChat
    ? "chat"
    : target === "proactive_default"
      ? "agent"
      : (profile as SessionPolicy).mode;
  const configuredFeishuSessions = savedConfig.adapters
    .filter((a) => a.type === "feishu" && a.enabled && a.app_id)
    .flatMap((a) => [
      ...(a.owner_id ? [adapterSessionId(a, "private", a.owner_id)] : []),
      ...a.groups.map((group) => adapterSessionId(a, "group", group)),
    ]);
  const knownSessions = [
    "web:owner",
    session,
    ...Object.keys(savedConfig.policy.sessions),
    ...Object.keys(policy.sessions),
    ...configuredFeishuSessions,
    ...(sessions.data ?? [])
      .filter((row) => !row.background)
      .map((row) => row.id),
  ].filter((id) => MAIN_SESSION.test(id));
  const tools = (refreshingConfig ? undefined : catalog.data?.tools) ?? [];
  function update(next: ToolPolicy | SessionPolicy) {
    setConfig({
      ...config,
      policy:
        target === "session"
          ? {
              ...policy,
              sessions: {
                ...policy.sessions,
                [session]: forcedChat
                  ? { ...next, mode: "chat" }
                  : (next as SessionPolicy),
              },
            }
          : { ...policy, [target]: next },
    });
  }

  function restoreSessionDefaults() {
    const sessions = { ...policy.sessions };
    delete sessions[session];
    setConfig({ ...config, policy: { ...policy, sessions } });
  }

  return {
    target,
    setTarget,
    session,
    setSession,
    catalog,
    refreshingConfig,
    effective,
    sessions,
    policy,
    profile,
    dirtyPolicy,
    mode,
    forcedChat,
    knownSessions,
    tools,
    update,
    restoreSessionDefaults,
  };
}
export type PolicyTarget = ReturnType<typeof usePolicyTarget>;
