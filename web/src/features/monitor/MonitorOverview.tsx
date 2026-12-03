import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowUpRight, Bot, Cable, ShieldCheck, Wrench } from "lucide-react";
import type { Settings } from "../../api/types";
import type { PageProps, NavigationProps } from "../../pages/common";
import { IconButton } from "../../ui/workspace";
import { ApprovalBanner } from "../chat/ApprovalBanner";
import { useState } from "react";
import "./monitor.css";
import { UsageStatistics } from "./UsageStatistics";
import { FirstRunChecklist } from "../../components/FirstRunChecklist";
import { desktop } from "../../components/DesktopTitleBar";

export function MonitorOverview({
  client,
  act,
  onNavigate,
  config,
}: { config?: Settings } & PageProps & NavigationProps) {
  const { t } = useTranslation(["overview", "shell", "dashboard"]);
  const [busy, setBusy] = useState(false);
  async function resolve(id: string, allow: boolean) {
    setBusy(true);
    try {
      await act(
        () => client.resolveApproval(id, allow),
        t(allow ? "allowedOnce" : "deniedOnce"),
      );
    } finally {
      setBusy(false);
    }
  }
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => client.health(),
    refetchInterval: 10000,
  });
  const approvals = useQuery({
    queryKey: ["records", "approval", "pending", 1],
    queryFn: () => client.recordsPage("approval", 1, 20, "pending"),
    refetchInterval: 4000,
  });
  const diagnostics = useQuery({
    queryKey: ["diagnostics"],
    queryFn: () => client.diagnostics(),
    staleTime: 60000,
    refetchInterval: 60000,
    retry: false,
  });
  const metrics = [
    {
      label: t("shell:workspace.channels"),
      value: health.data
        ? Object.keys(health.data.adapters ?? {}).length
        : null,
      icon: Cable,
    },
    {
      label: t("metrics.tools.label"),
      value: health.data?.tools.length,
      icon: Wrench,
    },
    {
      label: t("metrics.approvals.label"),
      value: approvals.data?.total,
      icon: ShieldCheck,
    },
    {
      label: t("metrics.subagents.label"),
      value: health.data?.subagents,
      icon: Bot,
    },
  ] as const;
  return (
    <div className="monitor-view monitor-stack">
      <div className="monitor-health">
        {metrics.map(({ label, value, icon: Icon }) => (
          <div key={label}>
            <Icon size={16} />
            <span>{label}</span>
            <strong>{value ?? "—"}</strong>
          </div>
        ))}
      </div>
      {[health.error, approvals.error].map(
        (error, i) =>
          error && (
            <p key={i} role="alert">
              {error.message}
            </p>
          ),
      )}
      {diagnostics.data?.warnings.length ? (
        <section role="alert" className="monitor-section">
          <h2>{t("dashboard:configCheck")}</h2>
          <ul>
            {diagnostics.data.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {approvals.data?.total ? (
        <section className="monitor-section">
          <header className="monitor-toolbar">
            <h2>{t("pendingTitle", { count: approvals.data.total })}</h2>
            <IconButton
              label={t("shell:workspace.reviews")}
              onClick={() => onNavigate("approvals")}
            >
              <ArrowUpRight size={16} />
            </IconButton>
          </header>
          {approvals.data.items.slice(0, 3).map((row) => (
            <ApprovalBanner
              key={row.id}
              approval={row}
              busy={busy}
              onResolve={(allow) => void resolve(row.id, allow)}
            />
          ))}
        </section>
      ) : null}
      <UsageStatistics client={client} models={config?.models ?? []} />
      {!desktop && config && (
        <FirstRunChecklist config={config} onNavigate={onNavigate} />
      )}
    </div>
  );
}
