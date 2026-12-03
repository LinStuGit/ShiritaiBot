import { ModelPerformanceCharts } from "../components/ModelPerformanceCharts";
import { modelColor, type ChartModel } from "../lib/charts";
import { configuredModelName, modelName } from "../lib/models";
import { LoadingBar } from "../components/LoadingBar";
import { MetricIcon } from "../components/MetricIcon";
import i18n, { tx } from "../i18n";
import { QueryErrorNotice } from "../components/QueryErrorNotice";
import { SessionOptions } from "../components/SessionPicker";
import { UsageChart, type Series } from "../features/monitor/UsageChart";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ApiClient } from "../api/client";
import type {
  Currency,
  ModelUsage,
  Statistics,
  TokenBucket,
} from "../api/types";
import { formatDateTime, formatNumber, ownerTimeZone } from "../lib/utils";

const CURRENCY_SYMBOL: Record<Currency, string> = { USD: "$", CNY: "¥" };
const CURRENCY_STORAGE_KEY = "shiritaibot.cost-currency";

function savedCurrency(): Currency {
  try {
    return localStorage.getItem(CURRENCY_STORAGE_KEY) === "CNY" ? "CNY" : "USD";
  } catch {
    return "USD";
  }
}

function formatCost(value: number, currency: Currency): string {
  const digits = value > 0 && value < 0.01 ? 4 : 2;
  return CURRENCY_SYMBOL[currency] + value.toFixed(digits);
}

function formatRate(value: number | null): string {
  return value === null ? "—" : (value * 100).toFixed(1) + "%";
}

function convertedCost(
  value: number,
  source: Currency,
  target: Currency,
  rate: number | null,
): string {
  if (source === target || rate === null) return formatCost(value, source);
  return formatCost(target === "CNY" ? value * rate : value / rate, target);
}

function totalCost(
  costs: Statistics["costs"],
  currency: Currency,
  rate: number | null,
): string {
  if (rate !== null && Object.keys(costs).length) {
    const total =
      currency === "CNY"
        ? (costs.CNY ?? 0) + (costs.USD ?? 0) * rate
        : (costs.USD ?? 0) + (costs.CNY ?? 0) / rate;
    return formatCost(total, currency);
  }
  const parts = (Object.keys(CURRENCY_SYMBOL) as Currency[])
    .filter((currency) => costs[currency] !== undefined)
    .map((currency) => formatCost(costs[currency]!, currency));
  return parts.length ? parts.join(" + ") : "—";
}

function ModelTable({
  rows,
  currency,
  rate,
  models,
}: {
  rows: ModelUsage[];
  currency: Currency;
  rate: number | null;
  models: Map<string, ChartModel>;
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>{i18n.t("dashboard:usage.title")}</h3>
      </div>
      {rows.length ? (
        <div className="table-scroll">
          <table className="usage-table">
            <thead>
              <tr>
                <th scope="col">{i18n.t("dashboard:col.model")}</th>
                <th scope="col">{i18n.t("dashboard:col.calls")}</th>
                <th scope="col">{i18n.t("dashboard:col.input")}</th>
                <th scope="col">{i18n.t("dashboard:col.cached")}</th>
                <th scope="col">{i18n.t("dashboard:col.hitRate")}</th>
                <th scope="col">{i18n.t("dashboard:col.output")}</th>
                <th scope="col">{i18n.t("dashboard:col.cost")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.model}>
                  <th scope="row">{models.get(row.model)?.label}</th>
                  <td>{formatNumber(row.llm_calls)}</td>
                  <td>{formatNumber(row.input_tokens)}</td>
                  <td>{formatNumber(row.cached_tokens)}</td>
                  <td>
                    <span className="rate">
                      <i
                        aria-hidden="true"
                        style={{
                          width: `${(row.cache_hit_rate ?? 0) * 100}%`,
                        }}
                      />
                    </span>
                    {formatRate(row.cache_hit_rate)}
                  </td>
                  <td>{formatNumber(row.output_tokens)}</td>
                  <td>
                    {row.cost !== null && row.currency ? (
                      convertedCost(row.cost, row.currency, currency, rate)
                    ) : (
                      <span
                        className="muted"
                        title={i18n.t("dashboard:noPriceHint")}
                      >
                        {i18n.t("dashboard:noPrice")}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">{i18n.t("dashboard:noCalls")}</p>
      )}
    </section>
  );
}

const HOUR_RANGES = [
  [24, "dashboard:ranges.h24"],
  [72, "dashboard:ranges.d3"],
  [168, "dashboard:ranges.d7"],
  [720, "dashboard:ranges.d30"],
] as const;
const UNATTRIBUTED = "unattributed";

const OTHER_COLOR = "#9aa3b2";

function modelSeries(
  rows: TokenBucket[],
  models: Map<string, ChartModel>,
): Series[] {
  const present = new Set(rows.flatMap((row) => Object.keys(row.models ?? {})));
  const visible = [...models.values()].filter((model) => present.has(model.id));
  const maxSeries = 8;
  const own =
    visible.length > maxSeries ? visible.slice(0, maxSeries - 1) : visible;
  const rest = visible.slice(own.length);
  const series: Series[] = own.map(({ id, label, color }) => ({
    key: "model:" + id,
    label,
    color,
    value: (row) => row.models?.[id] ?? 0,
  }));
  if (rest.length)
    series.push({
      key: "other",
      label: i18n.t("dashboard:other", { count: rest.length }),
      color: OTHER_COLOR,
      value: (row) =>
        rest.reduce((sum, model) => sum + (row.models?.[model.id] ?? 0), 0),
    });
  return series;
}

function field(key: keyof Statistics["totals"]) {
  return (row: TokenBucket) => row[key];
}

export function Dashboard({ client }: { client: ApiClient }) {
  const [hours, setHours] = useState<number>(24);
  const [session, setSession] = useState("");
  const [currency, setCurrency] = useState<Currency>(savedCurrency);
  const exchange = useQuery({
    queryKey: ["exchange-rate"],
    queryFn: () => client.exchangeRate(),
    staleTime: 300000,
    refetchInterval: 300000,
    retry: false,
  });
  const rate = exchange.data?.usd_cny ?? null;
  const toggleCurrency = () => {
    const next = currency === "USD" ? "CNY" : "USD";
    setCurrency(next);
    try {
      localStorage.setItem(CURRENCY_STORAGE_KEY, next);
    } catch {
      // Currency selection still works when browser storage is unavailable.
    }
  };
  const query = useQuery({
    queryKey: ["stats", hours, session],
    queryFn: () =>
      client.stats(hours, session === UNATTRIBUTED ? "" : session || undefined),
    refetchInterval: 30000,
  });
  const sessions = useQuery({
    queryKey: ["stats-sessions"],
    queryFn: () => client.statsSessions(),
    refetchInterval: 30000,
  });
  const chats = useQuery({
    queryKey: ["web-chats"],
    queryFn: () => client.webChats(),
  });
  const sessionNames = new Map(
    chats.data?.map((chat) => [chat.id, chat.title]),
  );
  const sessionIds = [
    "web:owner",
    ...(sessions.data ?? []),
    ...sessionNames.keys(),
  ];
  if (session && session !== UNATTRIBUTED) sessionIds.push(session);
  const data: Statistics | undefined = query.data;
  const daily = data ? data.bucket_hours === 24 : hours > 168;
  const config = useQuery({
    queryKey: ["config"],
    queryFn: () => client.config(),
  });
  const diagnostics = useQuery({
    queryKey: ["diagnostics"],
    queryFn: () => client.diagnostics(),
    staleTime: 60000,
    refetchInterval: 60000,
    retry: false,
  });
  const warnings = diagnostics.data?.warnings ?? [];
  const configured = config.data?.models ?? [];
  const recorded = (data?.buckets ?? []).flatMap((row) => [
    ...Object.keys(row.models ?? {}),
    ...Object.keys(row.model_performance ?? {}),
  ]);
  const models = new Map<string, ChartModel>();
  configured.forEach((model, index) => {
    models.set(model.id, {
      id: model.id,
      label: configuredModelName(model),
      color: modelColor(model.id, index),
    });
  });
  const recordedLabels = new Map(
    (data?.models ?? []).map((row) => [row.model, row.model_label]),
  );
  for (const id of [
    ...new Set([...recorded, ...(data?.models ?? []).map((row) => row.model)]),
  ].sort()) {
    if (!models.has(id))
      models.set(id, {
        id,
        label: recordedLabels.get(id) || modelName("", id),
        color: modelColor(id, -1),
      });
  }

  return (
    <section className="dashboard">
      <div className="panel-head">
        <div>
          <h2>{i18n.t("dashboard:title")}</h2>
          <p className="muted">
            {i18n.t(
              daily ? "dashboard:summaryDaily" : "dashboard:summaryHourly",
              { zone: ownerTimeZone() },
            )}
          </p>
        </div>
        <div className="dashboard-filters">
          <select
            aria-label={i18n.t("dashboard:sessionFilter")}
            value={session}
            onChange={(event) => setSession(event.target.value)}
          >
            <option value="">{i18n.t("dashboard:allSessions")}</option>
            <option value={UNATTRIBUTED}>
              {i18n.t("dashboard:unattributed")}
            </option>
            <SessionOptions ids={sessionIds} titles={sessionNames} />
          </select>
          <div
            className="range-tabs"
            role="group"
            aria-label={i18n.t("dashboard:range")}
          >
            {HOUR_RANGES.map(([value, label]) => (
              <button
                type="button"
                key={value}
                className={hours === value ? "selected" : ""}
                aria-pressed={hours === value}
                onClick={() => setHours(value)}
              >
                {tx(label)}
              </button>
            ))}
          </div>
        </div>
      </div>
      {query.error && (
        <QueryErrorNotice
          message={i18n.t("dashboard:statsFailed", {
            error: query.error.message,
          })}
        />
      )}
      {sessions.error && (
        <QueryErrorNotice
          message={i18n.t("dashboard:sessionsFailed", {
            error: sessions.error.message,
          })}
        />
      )}
      {warnings.length > 0 && (
        <section className="panel" role="alert">
          <div className="panel-head">
            <h3>{i18n.t("dashboard:configCheck")}</h3>
          </div>
          <ul className="muted">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </section>
      )}
      {data && data.totals && data.buckets ? (
        <>
          <div className="metrics metrics-wide">
            {(
              [
                ["tokens", formatNumber(data.totals.total_tokens)],
                [
                  "cacheRate",
                  formatRate(
                    data.totals.input_tokens
                      ? data.totals.cached_tokens / data.totals.input_tokens
                      : null,
                  ),
                ],
                ["cost", totalCost(data.costs ?? {}, currency, rate)],
                ["messages", formatNumber(data.totals.messages)],
                ["llmCalls", formatNumber(data.totals.llm_calls)],
                ["failedTurns", formatNumber(data.totals.failed_turns)],
              ] as const
            ).map(([id, value]) => (
              <div
                className={`metric${id === "cost" ? " cost-metric" : ""}`}
                key={id}
              >
                <MetricIcon id={id} />
                <span>{i18n.t(`dashboard:metrics.${id}`)}</span>
                <strong>{value}</strong>
                {id === "cost" && (
                  <small className="cost-exchange-rate" role="status">
                    {rate !== null ? (
                      <>
                        <span
                          title={
                            exchange.data?.updated_at
                              ? i18n.t("dashboard:ratesUpdated", {
                                  time: formatDateTime(
                                    exchange.data.updated_at,
                                  ),
                                  zone: ownerTimeZone(),
                                })
                              : undefined
                          }
                        >
                          1 USD ≈ {rate.toFixed(4)} CNY
                          {exchange.data?.stale || exchange.error
                            ? i18n.t("dashboard:staleRate")
                            : ""}
                        </span>
                        {" · "}
                        <a
                          href="https://www.exchangerate-api.com"
                          target="_blank"
                          rel="noreferrer"
                        >
                          Rates By Exchange Rate API
                        </a>
                      </>
                    ) : exchange.isPending ? (
                      <LoadingBar
                        compact
                        label={i18n.t("dashboard:loadingRate")}
                      />
                    ) : (
                      i18n.t("dashboard:noRate")
                    )}
                  </small>
                )}
                <div className="metric-footer">
                  <small>
                    {hours === 24
                      ? i18n.t("dashboard:past24h")
                      : i18n.t("dashboard:pastDays", { count: hours / 24 })}
                  </small>
                  {id === "cost" && (
                    <button
                      type="button"
                      className="currency-toggle"
                      onClick={toggleCurrency}
                      aria-label={i18n.t(
                        currency === "USD"
                          ? "dashboard:toCny"
                          : "dashboard:toUsd",
                      )}
                      title={i18n.t(
                        currency === "USD"
                          ? "dashboard:usdSelected"
                          : "dashboard:cnySelected",
                      )}
                    >
                      {currency === "USD" ? "$ USD" : "¥ CNY"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <ModelPerformanceCharts
            rows={data.buckets}
            models={models}
            daily={daily}
          />
          <UsageChart
            title={i18n.t("dashboard:tokenChart")}
            rows={data.buckets}
            daily={daily}
            series={[
              {
                key: "total",
                label: i18n.t("dashboard:totalUsage"),
                color: "var(--text)",
                value: field("total_tokens"),
              },
              ...modelSeries(data.buckets, models),
            ]}
          />
          <ModelTable
            rows={data.models ?? []}
            models={models}
            currency={currency}
            rate={rate}
          />
          <UsageChart
            title={i18n.t("dashboard:messagesChart")}
            rows={data.buckets}
            daily={daily}
            series={[
              {
                key: "incoming_messages",
                label: i18n.t("dashboard:userMessages"),
                color: "var(--chart-incoming)",
                value: field("incoming_messages"),
              },
              {
                key: "outgoing_messages",
                label: i18n.t("dashboard:assistantReplies"),
                color: "var(--chart-outgoing)",
                value: field("outgoing_messages"),
              },
            ]}
          />
          <p className="muted stats-note">
            {i18n.t("dashboard:statsNote", {
              start: formatDateTime(data.start),
              end: formatDateTime(data.end),
              cached: formatNumber(data.totals.cached_tokens),
            })}
          </p>
        </>
      ) : (
        !query.error && <LoadingBar label={i18n.t("dashboard:loadingStats")} />
      )}
    </section>
  );
}
