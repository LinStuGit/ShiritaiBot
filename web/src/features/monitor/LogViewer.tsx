import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import * as Popover from "@radix-ui/react-popover";
import { FileText, ListFilter, RefreshCw, Search } from "lucide-react";
import type { PageProps } from "../../pages/common";
import { formatTime } from "../../lib/utils";
import { HelpPopover, IconButton, Switch } from "../../ui/workspace";
import { SegmentedControl } from "../../ui/SegmentedControl";
import { EmptyState } from "../../ui/EmptyState";
import { LoadingBar } from "../../components/LoadingBar";
import { MonitorRecord, statusTone } from "./MonitorRecord";

function LogFeed({ client, act, raw }: { raw: boolean } & PageProps) {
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
    enabled: !raw,
    refetchInterval: !raw && follow ? 2000 : false,
  });
  const file = useQuery({
    queryKey: ["raw-logs", limit, filter],
    queryFn: () => client.rawLogs(limit, filter),
    enabled: raw,
    refetchInterval: raw && follow ? 3000 : false,
  });
  const record = useQuery({
    queryKey: ["log-level"],
    queryFn: () => client.logLevel(),
    enabled: !raw,
  });
  const query = raw ? file : logs;
  const entries = logs.data?.entries ?? [],
    lines = file.data?.lines ?? [];
  const data = raw ? file.data : logs.data;
  useEffect(() => {
    if (follow && viewer.current)
      viewer.current.scrollTop = viewer.current.scrollHeight;
  }, [data, follow]);
  const label = t(raw ? "raw.filter" : "runtime.filter");
  return (
    <>
      <div className="monitor-toolbar">
        <label className="monitor-search">
          <Search size={15} />
          <input
            type="search"
            aria-label={label}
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
                {!raw && (
                  <>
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
                  </>
                )}
                <label>
                  {t(raw ? "raw.lines" : "count")}
                  <select
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                  >
                    {[200, 500, 1000, 2000].map((n) => (
                      <option key={n} value={n}>
                        {t(raw ? "recentLines" : "recentEntries", { count: n })}
                      </option>
                    ))}
                  </select>
                </label>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <IconButton
            label={t("raw.refresh")}
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            <RefreshCw size={15} />
          </IconButton>
          <HelpPopover label={t(raw ? "raw.title" : "runtime.title")}>
            {t(raw ? "raw.hint" : "runtime.hint")}
          </HelpPopover>
        </div>
      </div>
      {query.isPending && <LoadingBar label={t("loading")} />}
      {query.error && (
        <p role="alert">
          {t(raw ? "raw.failed" : "runtime.failed", {
            error: query.error.message,
          })}
        </p>
      )}
      {(raw ? lines.length : entries.length) > 0 ? (
        <div
          className="monitor-log"
          ref={viewer}
          tabIndex={0}
          role="region"
          aria-label={t(raw ? "raw.title" : "runtime.title")}
        >
          {raw ? (
            <pre>{lines.join("\n")}</pre>
          ) : (
            entries.map((entry, index) => (
              <div className="monitor-log-line" key={entry.at + "-" + index}>
                <time dateTime={entry.at}>{formatTime(entry.at)}</time>
                <b data-tone={statusTone(entry.level)}>{entry.level}</b>
                <span>
                  [{entry.source}]{" "}
                  {entry.tags.map((tag) => "[" + tag + "]").join(" ")}
                </span>{" "}
                {entry.message}
              </div>
            ))
          )}
        </div>
      ) : (
        data &&
        !query.error && (
          <EmptyState
            icon={FileText}
            text={t(raw ? "raw.empty" : "runtime.empty")}
          />
        )
      )}
    </>
  );
}

function ActivityLog({ client }: Pick<PageProps, "client">) {
  const { t } = useTranslation(["logs", "overview"]);
  const feed = useQuery({
    queryKey: ["records", "activity"],
    queryFn: () => client.records("activity"),
    refetchInterval: 4000,
  });
  return (
    <>
      {feed.isPending && <LoadingBar label={t("loading")} />}
      {feed.error && (
        <p role="alert">
          {t("activity.failed", { error: feed.error.message })}
        </p>
      )}
      {feed.data?.map((row) => (
        <MonitorRecord
          key={row.id}
          title={row.kind}
          status={row.kind}
          detail={row.detail}
          time={row.at}
        />
      ))}
      {feed.data?.length === 0 && (
        <EmptyState icon={FileText} text={t("overview:activity.empty")} />
      )}
    </>
  );
}

export function LogViewer(props: PageProps) {
  const { t } = useTranslation("logs");
  const [tab, setTab] = useState<"runtime" | "activity" | "raw">("runtime");
  return (
    <section className="monitor-stack">
      <SegmentedControl
        label={t("tabs")}
        value={tab}
        onChange={setTab}
        options={(["runtime", "activity", "raw"] as const).map((value) => ({
          value,
          label: t(`${value}.title`),
        }))}
      />
      {tab === "activity" ? (
        <ActivityLog client={props.client} />
      ) : (
        <LogFeed key={tab} {...props} raw={tab === "raw"} />
      )}
    </section>
  );
}
