import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import * as Popover from "@radix-ui/react-popover";
import { FileText, ListFilter, RefreshCw, Search } from "lucide-react";
import type { PageProps } from "../../pages/common";
import { formatTime } from "../../lib/utils";
import { HelpPopover, IconButton, Switch } from "../../ui/workspace";
import { EmptyState } from "../../ui/EmptyState";
import { LoadingBar } from "../../components/LoadingBar";
import { statusTone } from "./MonitorRecord";

export function LogViewer({ client, act }: PageProps) {
  const { t } = useTranslation("logs");
  const [limit, setLimit] = useState(500),
    [filter, setFilter] = useState(""),
    [level, setLevel] = useState(""),
    [source, setSource] = useState(""),
    [follow, setFollow] = useState(true);
  const viewer = useRef<HTMLDivElement>(null);
  const cache = useQueryClient();
  const logs = useQuery({
    queryKey: ["logs", limit, level, source, filter],
    queryFn: () => client.logs({ limit, level, source, query: filter }),
    refetchInterval: follow ? 2000 : false,
  });
  const record = useQuery({
    queryKey: ["log-level"],
    queryFn: () => client.logLevel(),
  });
  const entries = logs.data?.entries ?? [];
  useEffect(() => {
    if (follow && viewer.current)
      viewer.current.scrollTop = viewer.current.scrollHeight;
  }, [logs.data, follow]);
  return (
    <section className="monitor-stack" aria-label={t("runtime.title")}>
      <div className="monitor-toolbar">
        <label className="monitor-search">
          <Search size={15} />
          <input
            type="search"
            aria-label={t("runtime.filter")}
            placeholder={t("filterPlaceholder")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <div className="monitor-line">
          <label className="monitor-line">
            <Switch label={t("follow")} value={follow} onChange={setFollow} />
            {t("follow")}
          </label>
          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                className="work-icon"
                aria-label={t("filter.label")}
                title={t("filter.label")}
              >
                <ListFilter size={16} />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="end"
                collisionPadding={12}
                sideOffset={6}
                className="work-help monitor-filters"
                aria-label={t("filter.label")}
              >
                <label>
                  {t("filter.label")}
                  <select
                    value={level}
                    onChange={(e) => setLevel(e.target.value)}
                  >
                    {(["", "log", "warning", "error"] as const).map((v) => (
                      <option key={v} value={v}>
                        {t(`filter.${v || "all"}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("source.label")}
                  <select
                    value={source}
                    onChange={(e) => setSource(e.target.value)}
                  >
                    <option value="">{t("source.all")}</option>
                    {[
                      ...new Set([
                        ...(logs.data?.sources ?? []),
                        ...(source ? [source] : []),
                      ]),
                    ].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("record.label")}
                  <select
                    disabled={!record.data}
                    value={record.data?.level ?? "info"}
                    onChange={(e) => {
                      const v = e.target.value;
                      void act(async () => {
                        cache.setQueryData(
                          ["log-level"],
                          await client.setLogLevel(v),
                        );
                      }, t("record.updated"));
                    }}
                  >
                    {(["debug", "info", "warning", "error"] as const).map(
                      (v) => (
                        <option key={v} value={v}>
                          {v === "info" || v === "debug"
                            ? t(`record.${v}`)
                            : v.toUpperCase()}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  {t("count")}
                  <select
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                  >
                    {[200, 500, 1000, 2000].map((n) => (
                      <option key={n} value={n}>
                        {t("recentEntries", { count: n })}
                      </option>
                    ))}
                  </select>
                </label>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <IconButton
            label={t("refresh")}
            onClick={() => void logs.refetch()}
            disabled={logs.isFetching}
          >
            <RefreshCw size={15} />
          </IconButton>
          <HelpPopover label={t("runtime.title")}>
            {t("runtime.hint")}
          </HelpPopover>
        </div>
      </div>
      {logs.isPending && <LoadingBar label={t("loading")} />}
      {logs.error && (
        <p role="alert">
          {t("runtime.failed", {
            error: logs.error.message,
          })}
        </p>
      )}
      {entries.length > 0 ? (
        <div
          className="monitor-log"
          ref={viewer}
          tabIndex={0}
          role="region"
          aria-label={t("runtime.title")}
        >
          {entries.map((entry, index) => (
            <div className="monitor-log-line" key={entry.at + "-" + index}>
              <time dateTime={entry.at}>{formatTime(entry.at)}</time>
              <b data-tone={statusTone(entry.level)}>{entry.level}</b>
              <span>
                [{entry.source}]{" "}
                {entry.tags.map((tag) => "[" + tag + "]").join(" ")}
              </span>{" "}
              {entry.message}
            </div>
          ))}
        </div>
      ) : (
        logs.data &&
        !logs.error && <EmptyState icon={FileText} text={t("runtime.empty")} />
      )}
    </section>
  );
}
