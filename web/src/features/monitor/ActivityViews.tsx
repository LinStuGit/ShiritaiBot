import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Activity, Bot, Square } from "lucide-react";
import type { PageProps } from "../../pages/common";
import { Details } from "../../components/Details";
import { PageNavigation, PAGE_SIZE } from "../../ui/PageNavigation";
import { EmptyState } from "../../ui/EmptyState";
import { LoadingBar } from "../../components/LoadingBar";
import { IconButton } from "../../ui/workspace";
import { MonitorRecord } from "./MonitorRecord";

export function EventTimeline({ client }: PageProps) {
  const { t } = useTranslation("events");
  const [page, setPage] = useState(1);
  const events = useQuery({
    queryKey: ["records", "event", page],
    queryFn: () => client.recordsPage("event", page, PAGE_SIZE),
    refetchInterval: 4000,
  });
  return (
    <section aria-label={t("timeline")}>
      {events.isPending && <LoadingBar label={t("loading")} />}
      {events.error && (
        <p role="alert">{t("loadFailed", { error: events.error.message })}</p>
      )}
      {events.data?.items.map((row) => (
        <MonitorRecord
          key={row.id}
          title={row.event.title}
          status={row.status}
          time={row.processed_at || row.event.occurred_at}
          detail={row.decision?.reason}
        >
          <small>
            {row.event.source} · {row.event.kind} ·{" "}
            {row.decision?.decision ?? row.status}
          </small>
          <Details value={row} />
        </MonitorRecord>
      ))}
      {events.data && !events.data.total && (
        <EmptyState icon={Activity} text={t("empty")} />
      )}
      {events.data && (
        <PageNavigation
          label={t("pages")}
          page={events.data.page}
          total={events.data.total}
          loading={events.isFetching}
          onChange={setPage}
        />
      )}
    </section>
  );
}

export function SubagentRuns({ client, act }: PageProps) {
  const { t } = useTranslation(["subagents", "common"]);
  const runs = useQuery({
    queryKey: ["records", "subagent_run"],
    queryFn: () => client.records("subagent_run"),
    refetchInterval: 4000,
  });
  const [stopping, setStopping] = useState<string | null>(null);
  async function stop(id: string) {
    setStopping(id);
    try {
      await act(() => client.cancelSubagent(id), t("runs.stopRequested"));
    } finally {
      setStopping(null);
    }
  }
  return (
    <section aria-label={t("runs.title")}>
      {runs.isPending && <LoadingBar label={t("common:loading")} />}
      {runs.error && (
        <p role="alert">{t("runs.failed", { error: runs.error.message })}</p>
      )}
      {runs.data?.map((row) => (
        <MonitorRecord
          key={row.id}
          title={row.instance}
          status={row.status}
          detail={row.result || row.error || row.task || row.workspace}
        >
          <div className="monitor-line">
            <small>{row.status}</small>
            {["running", "queued"].includes(row.status) && (
              <IconButton
                label={t("runs.stop")}
                disabled={stopping !== null}
                onClick={() => void stop(row.id)}
              >
                <Square size={14} />
              </IconButton>
            )}
          </div>
          {row.status === "needs_input" && row.question && (
            <p>
              <strong>{t("runs.waiting")}</strong>
              {row.question}
            </p>
          )}
          <Details value={row} />
        </MonitorRecord>
      ))}
      {runs.data?.length === 0 && (
        <EmptyState icon={Bot} text={t("runs.empty")} />
      )}
    </section>
  );
}
