import { ChevronDown, ChevronRight, TimerReset, Trash2 } from "lucide-react";
import { LoadingBar } from "../components/LoadingBar";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApprovalCard } from "../components/ApprovalCard";
import { Pagination, PAGE_SIZE } from "../components/Pagination";
import { EmptyState } from "../components/EmptyState";
import { Field } from "../components/FieldForm";
import { QueryErrorNotice } from "../components/QueryErrorNotice";
import { POLICY_FIELDS } from "../config/schema";
import { usePolicyTarget, type Target } from "../hooks/usePolicyTarget";
import { SessionOptions } from "../components/SessionPicker";
import {
  PERMISSIONS,
  PERMISSION_PRESETS,
  RISK_META,
  RISK_ORDER,
  deriveTraceBadge,
  groupToolsByCategory,
  inheritedSource,
  matchPreset,
  normalizeRisks,
  ruleCondition,
  toolRisk,
} from "../lib/permissions";
import { useGrants } from "../hooks/useGrants";
import type {
  ConfigSnapshot,
  PermissionPreset,
  SessionPolicy,
  ToolPermission,
  ToolRisk,
} from "../api/types";
import type { ConfigPageProps } from "./common";
import i18n from "../i18n";

export function ApprovalsPage({
  client,
  config,
  setConfig,
  act,
  saved,
  section,
  initialSession = "web:owner",
}: ConfigPageProps & { saved?: ConfigSnapshot; initialSession?: string }) {
  const {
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
    updateTool,
    updateCategory,
    applyPreset,
    removeRule,
    resolvedStatus,
    restoreSessionDefaults,
  } = usePolicyTarget({ client, config, setConfig, saved, initialSession });
  const grants = useGrants(client, target === "session" ? session : undefined);
  const [search, setSearch] = useState("");
  const [riskFilter, setRiskFilter] = useState<ToolRisk | "all">("all");
  const [onlyCustom, setOnlyCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [closedWhileFiltering, setClosedWhileFiltering] = useState<
    Record<string, boolean>
  >({});
  const [pendingPage, setPendingPage] = useState(1);
  const [reviewPage, setReviewPage] = useState(1);
  const approvals = useQuery({
    queryKey: ["records", "approval", "pending", pendingPage],
    queryFn: () =>
      client.recordsPage("approval", pendingPage, PAGE_SIZE, "pending"),
    refetchInterval: 4000,
  });
  const history = useQuery({
    queryKey: ["records", "approval", "history", reviewPage],
    queryFn: () =>
      client.recordsPage("approval", reviewPage, PAGE_SIZE, "history"),
    refetchInterval: 4000,
  });
  const pending = approvals.data?.items ?? [];
  const reviews = history.data?.items ?? [];

  const profileRisks = normalizeRisks(profile.risks);
  const matchedPreset = matchPreset(profileRisks);
  const { groups, totalToolCount, customCount } = groupToolsByCategory({
    tools,
    profile,
    search,
    riskFilter,
    onlyCustom,
  });
  const filtering = Boolean(
    search.trim() || riskFilter !== "all" || onlyCustom,
  );

  function isGroupOpen(category: string): boolean {
    if (filtering) return !closedWhileFiltering[category];
    return Boolean(openGroups[category]);
  }

  function toggleGroup(category: string) {
    if (filtering) {
      setClosedWhileFiltering((prev) => ({
        ...prev,
        [category]: !prev[category],
      }));
      return;
    }
    setOpenGroups((prev) => ({ ...prev, [category]: !prev[category] }));
  }

  function setAllGroups(open: boolean) {
    if (filtering) {
      const next: Record<string, boolean> = {};
      if (!open) {
        for (const group of groups) next[group.category] = true;
      }
      setClosedWhileFiltering(next);
      return;
    }
    const next: Record<string, boolean> = {};
    if (open) {
      for (const group of groups) next[group.category] = true;
    }
    setOpenGroups(next);
  }

  const allOpen =
    groups.length > 0 && groups.every((group) => isGroupOpen(group.category));

  async function resolve(id: string, allow: boolean) {
    setBusy(true);
    try {
      await act(
        () => client.resolveApproval(id, allow),
        allow ? i18n.t("approvals:allowed") : i18n.t("approvals:denied"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {section !== "data" && (
        <>
          <section className="panel">
            <h2>{i18n.t("approvals:availability.title")}</h2>
            <p className="muted">{i18n.t("approvals:availability.hint")}</p>
            <div className="field-grid">
              <label className="field">
                {i18n.t("approvals:scope")}
                <select
                  value={target}
                  onChange={(event) => {
                    setTarget(event.target.value as Target);
                    setOpenGroups({});
                    setClosedWhileFiltering({});
                  }}
                >
                  <option value="session">
                    {i18n.t("approvals:scopeSession")}
                  </option>
                  <option value="owner_default">
                    {i18n.t("approvals:scopeOwner")}
                  </option>
                  <option value="private_default">
                    {i18n.t("approvals:scopePrivate")}
                  </option>
                  <option value="group_default">
                    {i18n.t("approvals:scopeGroup")}
                  </option>
                  <option value="proactive_default">
                    {i18n.t("approvals:scopeProactive")}
                  </option>
                </select>
              </label>
              {target === "session" && (
                <div className="field">
                  <label htmlFor="approval-session">
                    {i18n.t("approvals:session")}
                  </label>
                  <div className="inline">
                    <select
                      id="approval-session"
                      value={session}
                      onChange={(event) => {
                        setSession(event.target.value);
                        setOpenGroups({});
                        setClosedWhileFiltering({});
                      }}
                    >
                      <SessionOptions ids={knownSessions} />
                    </select>
                    {policy.sessions[session] && (
                      <button type="button" onClick={restoreSessionDefaults}>
                        {i18n.t("approvals:resetDefault")}
                      </button>
                    )}
                  </div>
                </div>
              )}
              {target !== "proactive_default" && (
                <label className="field">
                  {i18n.t("approvals:mode.label")}
                  <select
                    aria-label={i18n.t("approvals:mode.label")}
                    value={mode}
                    disabled={forcedChat}
                    onChange={(event) =>
                      update({
                        ...profile,
                        mode: event.target.value as SessionPolicy["mode"],
                      })
                    }
                  >
                    <option value="chat">
                      {i18n.t("approvals:mode.chat")}
                    </option>
                    <option value="agent">
                      {i18n.t("approvals:mode.agent")}
                    </option>
                  </select>
                  {forcedChat && (
                    <small>{i18n.t("approvals:mode.feishuGroup")}</small>
                  )}
                </label>
              )}
              {target !== "proactive_default" && (
                <label className="field">
                  {i18n.t("approvals:sandbox.label")}
                  <select
                    value={
                      (profile as SessionPolicy).shell_workspace_isolation
                        ? "on"
                        : "off"
                    }
                    onChange={(event) =>
                      update({
                        ...(profile as SessionPolicy),
                        shell_workspace_isolation: event.target.value === "on",
                      })
                    }
                  >
                    <option value="off">{i18n.t("approvals:off")}</option>
                    <option value="on">{i18n.t("approvals:on")}</option>
                  </select>
                  <small>{i18n.t("approvals:sandbox.help")}</small>
                </label>
              )}
              <label className="field">
                {i18n.t("approvals:preset.label")}
                <select
                  aria-label={i18n.t("approvals:preset.label")}
                  value={matchedPreset}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === "custom") return;
                    applyPreset(value as PermissionPreset);
                  }}
                >
                  {matchedPreset === "custom" && (
                    <option value="custom" disabled>
                      {i18n.t("approvals:preset.custom")}
                    </option>
                  )}
                  {PERMISSION_PRESETS.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
                <small>{i18n.t("approvals:preset.help")}</small>
              </label>
            </div>
            <div
              className="risk-matrix"
              aria-label={i18n.t("approvals:riskMatrix")}
            >
              {RISK_ORDER.map((level) => (
                <div className="risk-matrix-row" key={level}>
                  <div>
                    <strong>{RISK_META[level].label}</strong>
                    <span className="badge">{level}</span>
                    <p className="muted">{RISK_META[level].description}</p>
                  </div>
                  <label className="field">
                    {i18n.t("approvals:riskDefault", {
                      risk: RISK_META[level].label,
                    })}
                    <select
                      aria-label={i18n.t("approvals:riskDefault", {
                        risk: RISK_META[level].label,
                      })}
                      value={profileRisks[level]}
                      onChange={(event) =>
                        update({
                          ...profile,
                          risks: {
                            ...profileRisks,
                            [level]: event.target.value as ToolPermission,
                          },
                        })
                      }
                    >
                      {Object.entries(PERMISSIONS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ))}
            </div>
            {dirtyPolicy && (
              <p className="muted" role="status">
                {i18n.t("approvals:unsaved")}
              </p>
            )}
            {target === "proactive_default" && (
              <p className="muted">{i18n.t("approvals:proactiveHint")}</p>
            )}
            {mode === "chat" && !forcedChat && target !== "session" && (
              <p className="muted">{i18n.t("approvals:chatHint")}</p>
            )}
            {catalog.error && (
              <QueryErrorNotice
                message={i18n.t("approvals:toolsFailed", {
                  error: catalog.error.message,
                })}
              />
            )}
            {sessions.error && (
              <QueryErrorNotice
                message={i18n.t("approvals:sessionsFailed", {
                  error: sessions.error.message,
                })}
              />
            )}
            <div className="field-grid">
              <label className="field">
                {i18n.t("approvals:search.label")}
                <input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setClosedWhileFiltering({});
                  }}
                  placeholder={i18n.t("approvals:search.placeholder")}
                />
              </label>
              <label className="field">
                {i18n.t("approvals:riskFilter")}
                <select
                  aria-label={i18n.t("approvals:riskFilter")}
                  value={riskFilter}
                  onChange={(event) => {
                    setRiskFilter(event.target.value as ToolRisk | "all");
                    setClosedWhileFiltering({});
                  }}
                >
                  <option value="all">{i18n.t("approvals:allRisks")}</option>
                  {RISK_ORDER.map((level) => (
                    <option key={level} value={level}>
                      {i18n.t("withDetail", {
                        label: RISK_META[level].label,
                        detail: level,
                      })}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field risk-filter-toggle">
                <input
                  type="checkbox"
                  checked={onlyCustom}
                  onChange={(event) => {
                    setOnlyCustom(event.target.checked);
                    setClosedWhileFiltering({});
                  }}
                />
                <span>
                  {i18n.t("approvals:onlyCustom", { count: customCount })}
                </span>
              </label>
            </div>
            {groups.length > 0 && (
              <div className="tool-group-toolbar">
                <button type="button" onClick={() => setAllGroups(!allOpen)}>
                  {i18n.t(
                    allOpen ? "approvals:collapseAll" : "approvals:expandAll",
                  )}
                </button>
              </div>
            )}
            <div className="tool-permission-list">
              {groups.length > 0 && (
                <div className="tool-group-stack">
                  {groups.map((group) => {
                    const open = isGroupOpen(group.category);
                    const groupInheritLabel = group.parentOverride
                      ? i18n.t("approvals:groupInheritParent", {
                          permission: PERMISSIONS[group.parentOverride],
                        })
                      : i18n.t("approvals:groupInherit");
                    return (
                      <section
                        className="tool-group-card"
                        key={group.category}
                        data-open={open}
                      >
                        <div className="tool-group-header">
                          <button
                            type="button"
                            className="tool-group-toggle"
                            aria-expanded={open}
                            aria-label={i18n.t(
                              open
                                ? "approvals:collapseGroup"
                                : "approvals:expandGroup",
                              { group: group.title },
                            )}
                            onClick={() => toggleGroup(group.category)}
                          >
                            <ChevronRight
                              size={16}
                              className="tool-group-chevron"
                              aria-hidden="true"
                            />
                            <strong className="tool-group-title">
                              {group.title}
                            </strong>
                            {group.code && group.code !== group.title && (
                              <code className="tool-group-code">
                                {group.code}
                              </code>
                            )}
                            <span className="tool-trace-pill">
                              {i18n.t("approvals:groupCount", {
                                count: group.isWildcardParent
                                  ? group.totalCount
                                  : group.items.length,
                              })}
                            </span>
                            {group.directOverride && (
                              <span
                                className="tool-trace-pill"
                                data-tone="accent"
                              >
                                {i18n.t("approvals:groupConfigured")}
                              </span>
                            )}
                            {group.customToolCount > 0 && (
                              <span
                                className="tool-trace-pill"
                                data-tone="accent"
                              >
                                {i18n.t("approvals:groupCustom", {
                                  count: group.customToolCount,
                                })}
                              </span>
                            )}
                          </button>
                          {group.canConfigureGroup && (
                            <div className="tool-group-controls">
                              <select
                                aria-label={i18n.t(
                                  "approvals:groupPermission",
                                  { group: group.title },
                                )}
                                value={group.directOverride ?? "inherit"}
                                onChange={(event) =>
                                  updateCategory(
                                    group.category,
                                    event.target.value as
                                      ToolPermission | "inherit",
                                  )
                                }
                              >
                                <option value="inherit">
                                  {groupInheritLabel}
                                </option>
                                {Object.entries(PERMISSIONS).map(
                                  ([value, label]) => (
                                    <option key={value} value={value}>
                                      {label}
                                    </option>
                                  ),
                                )}
                              </select>
                            </div>
                          )}
                        </div>
                        {open &&
                          (group.items.length > 0 ? (
                            <div className="table-scroll">
                              <table
                                className="tool-table"
                                aria-label={i18n.t("approvals:toolTable")}
                              >
                                <colgroup>
                                  <col className="tool-name-col" />
                                  <col className="tool-risk-col" />
                                  <col />
                                  <col className="tool-permission-col" />
                                  <col className="tool-status-col" />
                                </colgroup>
                                <thead>
                                  <tr>
                                    <th scope="col">
                                      {i18n.t("approvals:col.name")}
                                    </th>
                                    <th scope="col">
                                      {i18n.t("approvals:col.risk")}
                                    </th>
                                    <th scope="col">
                                      {i18n.t("approvals:col.details")}
                                    </th>
                                    <th scope="col">
                                      {i18n.t("approvals:col.permission")}
                                    </th>
                                    <th scope="col">
                                      {i18n.t("approvals:col.status")}
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {group.items.map(({ name, tool }) => {
                                    const level = toolRisk(tool);
                                    const inherited = inheritedSource(
                                      profile,
                                      tool,
                                    );
                                    const traceBadge = deriveTraceBadge({
                                      name,
                                      tool,
                                      profile,
                                      target,
                                      mode,
                                      hasEffectiveCatalog: Boolean(effective),
                                      dirtyPolicy,
                                    });
                                    const description = tool
                                      ? tool.description?.trim() ||
                                        i18n.t("approvals:noDescription")
                                      : i18n.t("approvals:pluginNotLoaded");
                                    return (
                                      <tr key={name}>
                                        <th scope="row">
                                          <div className="tool-name-cell">
                                            <span>{name}</span>
                                            {tool?.read_only && (
                                              <span className="tool-trace-pill">
                                                {i18n.t("approvals:readOnly")}
                                              </span>
                                            )}
                                          </div>
                                        </th>
                                        <td>
                                          <span
                                            className="tool-risk-pill"
                                            data-risk={tool ? level : "unknown"}
                                          >
                                            {tool
                                              ? RISK_META[level].label
                                              : i18n.t("approvals:unknown")}
                                          </span>
                                        </td>
                                        <td>
                                          <details className="tool-details">
                                            <summary>
                                              <span className="tool-description-preview">
                                                {description}
                                              </span>
                                              <span className="tool-description-source">
                                                {i18n.t(
                                                  "approvals:sourcePlugin",
                                                  {
                                                    plugin:
                                                      tool?.plugin ??
                                                      i18n.t(
                                                        "approvals:notLoaded",
                                                      ),
                                                  },
                                                )}
                                              </span>
                                              <ChevronDown
                                                size={14}
                                                aria-hidden="true"
                                              />
                                            </summary>
                                            <p>{description}</p>
                                          </details>
                                        </td>
                                        <td>
                                          <select
                                            aria-label={i18n.t(
                                              "approvals:toolPermission",
                                              { name },
                                            )}
                                            value={
                                              profile.tools[name] ?? "inherit"
                                            }
                                            onChange={(event) =>
                                              updateTool(
                                                name,
                                                event.target.value as
                                                  ToolPermission | "inherit",
                                              )
                                            }
                                          >
                                            <option value="inherit">
                                              {i18n.t(
                                                inherited.fromCategory
                                                  ? "approvals:followCategory"
                                                  : "approvals:followPreset",
                                                {
                                                  permission:
                                                    PERMISSIONS[
                                                      inherited.permission
                                                    ],
                                                },
                                              )}
                                            </option>
                                            {Object.entries(PERMISSIONS).map(
                                              ([value, label]) => (
                                                <option
                                                  key={value}
                                                  value={value}
                                                >
                                                  {label}
                                                </option>
                                              ),
                                            )}
                                          </select>
                                        </td>
                                        <td>
                                          <div className="tool-status-cell">
                                            <span>
                                              {resolvedStatus(name, tool)}
                                            </span>
                                            {traceBadge && (
                                              <span
                                                className="tool-trace-pill"
                                                data-tone={traceBadge.tone}
                                                title={traceBadge.reason}
                                              >
                                                {traceBadge.label}
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            <p className="muted tool-group-empty">
                              {i18n.t(
                                group.isWildcardParent
                                  ? group.category === "mcp"
                                    ? "approvals:groupWildcardMcp"
                                    : "approvals:groupWildcardPlugin"
                                  : "approvals:groupOrphan",
                              )}
                            </p>
                          ))}
                      </section>
                    );
                  })}
                </div>
              )}
              {(catalog.isPending || refreshingConfig) && (
                <LoadingBar label={i18n.t("approvals:loadingTools")} />
              )}
              {!catalog.isPending &&
                !catalog.isError &&
                !refreshingConfig &&
                !totalToolCount &&
                !customCount && (
                  <EmptyState text={i18n.t("approvals:noTools")} />
                )}
              {!catalog.isPending &&
                (totalToolCount > 0 || customCount > 0) &&
                !groups.length && (
                  <EmptyState text={i18n.t("approvals:noMatch")} />
                )}
            </div>
          </section>
          <section className="panel">
            <h2>{i18n.t("approvals:rules.title")}</h2>
            <p className="muted">{i18n.t("approvals:rules.hint")}</p>
            <h3 className="grant-subhead">
              {i18n.t("approvals:rules.rulesTitle")}
            </h3>
            {(profile.rules ?? []).length ? (
              <ul className="grant-list">
                {(profile.rules ?? []).map((rule) => (
                  <li key={rule.id}>
                    <div className="grant-item">
                      <strong>{rule.id}</strong>
                      <p className="muted">
                        <span
                          className="tool-trace-pill"
                          data-tone={
                            rule.effect === "deny" ? "danger" : "accent"
                          }
                        >
                          {i18n.t(`permissions:short.${rule.effect}`)}
                        </span>{" "}
                        {ruleCondition(rule)}
                        {rule.note ? ` · ${rule.note}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={i18n.t("approvals:rules.remove", {
                        id: rule.id,
                      })}
                      onClick={() => removeRule(rule.id)}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                      {i18n.t("approvals:rules.removeShort")}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">{i18n.t("approvals:rules.emptyRules")}</p>
            )}
            <h3 className="grant-subhead">
              {i18n.t("approvals:rules.leasesTitle")}
            </h3>
            {grants.query.error && (
              <QueryErrorNotice
                message={i18n.t("approvals:rules.failed", {
                  error: grants.query.error.message,
                })}
              />
            )}
            {grants.leases.length ? (
              <ul className="grant-list">
                {grants.leases.map((lease) => (
                  <li key={lease.id}>
                    <div className="grant-item">
                      <strong>{lease.label}</strong>
                      <p className="muted">
                        <span className="tool-trace-pill" data-tone="accent">
                          {i18n.t(`approvals:rules.scope.${lease.scope_kind}`)}
                        </span>{" "}
                        {lease.action_prefix || lease.tool || lease.category}
                        {lease.scope ? ` · ${lease.scope}` : ""} ·{" "}
                        {i18n.t("approvals:rules.remaining", {
                          seconds: lease.remaining_seconds,
                        })}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={i18n.t("approvals:rules.revoke", {
                        label: lease.label,
                      })}
                      disabled={grants.revoke.isPending}
                      onClick={() =>
                        grants.revoke.mutate({
                          key: lease.id,
                          scope: lease.scope,
                        })
                      }
                    >
                      <TimerReset size={15} aria-hidden="true" />
                      {i18n.t("approvals:rules.revokeShort")}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              !grants.query.error && (
                <p className="muted">{i18n.t("approvals:rules.emptyLeases")}</p>
              )
            )}
            {grants.revoke.error && (
              <QueryErrorNotice
                message={i18n.t("approvals:rules.revokeFailed", {
                  error: grants.revoke.error.message,
                })}
              />
            )}
          </section>
          <section className="panel">
            <h2>{i18n.t("approvals:approvalSettings")}</h2>
            <p className="muted">{i18n.t("approvals:approvalSettingsHint")}</p>
            <div className="field-grid">
              {POLICY_FIELDS.map((spec) => (
                <Field
                  key={spec.key}
                  spec={spec}
                  value={policy[spec.key as keyof typeof policy]}
                  onChange={(next) =>
                    setConfig({
                      ...config,
                      policy: { ...policy, [spec.key]: next },
                    })
                  }
                />
              ))}
            </div>
          </section>
        </>
      )}
      {section !== "settings" && (
        <>
          <section className="panel">
            <h2>
              {i18n.t("approvals:pendingTitle", {
                count: approvals.data?.total ?? 0,
              })}
            </h2>
            {approvals.error && (
              <QueryErrorNotice
                message={i18n.t("approvals:approvalsFailed", {
                  error: approvals.error.message,
                })}
              />
            )}
            {pending.length
              ? pending.map((row) => (
                  <ApprovalCard
                    key={row.id}
                    approval={row}
                    busy={busy}
                    onResolve={(allow) => void resolve(row.id, allow)}
                  />
                ))
              : !approvals.isPending &&
                !approvals.error && (
                  <EmptyState text={i18n.t("approvals:noPending")} />
                )}
            <Pagination
              label={i18n.t("approvals:pendingList")}
              page={approvals.data?.page ?? pendingPage}
              total={approvals.data?.total ?? 0}
              loading={approvals.isFetching || busy}
              onChange={setPendingPage}
            />
          </section>
          <section className="panel">
            <h2>{i18n.t("approvals:history.title")}</h2>
            {history.error && (
              <QueryErrorNotice
                message={i18n.t("approvals:historyFailed", {
                  error: history.error.message,
                })}
              />
            )}
            {reviews.length
              ? reviews.map((row) => (
                  <article className="tool-permission-row" key={row.id}>
                    <div>
                      <strong>{row.tool}</strong>
                      <span className="badge">
                        {row.reviewer === "model"
                          ? i18n.t("approvals:reviewer.model")
                          : i18n.t("approvals:reviewer.manual")}
                      </span>
                      <span className="badge">
                        {row.status === "approved"
                          ? i18n.t("approvals:status.approved")
                          : row.status === "denied"
                            ? i18n.t("approvals:status.denied")
                            : row.status}
                      </span>
                      <p className="muted">
                        {row.scope} ·{" "}
                        {row.reason ?? i18n.t("approvals:status.reviewing")}
                      </p>
                      <details>
                        <summary>{i18n.t("approvals:arguments")}</summary>
                        <pre>{JSON.stringify(row.args, null, 2)}</pre>
                      </details>
                    </div>
                  </article>
                ))
              : !history.isPending &&
                !history.error && (
                  <EmptyState text={i18n.t("approvals:noHistory")} />
                )}
            <Pagination
              label={i18n.t("approvals:historyList")}
              page={history.data?.page ?? reviewPage}
              total={history.data?.total ?? 0}
              loading={history.isFetching}
              onChange={setReviewPage}
            />
          </section>
        </>
      )}{" "}
    </>
  );
}
