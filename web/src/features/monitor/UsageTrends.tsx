import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModelPerformance, Statistics } from "../../api/types";
import { SegmentedControl } from "../../ui/SegmentedControl";
import { TrendChart, type Trend } from "./TrendChart";

const metricInfo = {
  error_rate: { label: "errorRate", unit: "%", empty: "noSamples" },
  tps: { label: "tps", unit: " tokens/s", empty: "noTps" },
  ttft_ms: { label: "ttft", unit: " ms", empty: "noTtft" },
} as const;

export function UsageTrends({
  stats,
  names,
}: {
  stats: Statistics;
  names: Map<string, string>;
}) {
  const { t } = useTranslation(["dashboard", "charts"]);
  const [metric, setMetric] = useState<keyof ModelPerformance>("error_rate");
  const { buckets: rows } = stats,
    daily = stats.bucket_hours === 24;
  const present = new Set(rows.flatMap((row) => Object.keys(row.models ?? {})));
  const perf = new Set(
    rows.flatMap((row) => Object.keys(row.model_performance ?? {})),
  );
  const colors = new Map(
    [...new Set([...names.keys(), ...present, ...perf])].map((id, i) => [
      id,
      `var(--monitor-series-${i % 8})`,
    ]),
  );
  const modelLine = (id: string) => ({
    key: id,
    label: names.get(id) ?? id,
    color: colors.get(id)!,
  });
  const ids = [...present],
    own = ids.length > 8 ? ids.slice(0, 7) : ids,
    rest = ids.slice(own.length);
  const tokens: Trend[] = [
    {
      key: "total",
      label: t("totalUsage"),
      color: "var(--text)",
      sample: (row) => row.total_tokens,
    },
    ...own.map((id) => ({
      ...modelLine(id),
      sample: (row: (typeof rows)[number]) => row.models[id] ?? 0,
    })),
  ];
  if (rest.length)
    tokens.push({
      key: "other",
      label: t("other", { count: rest.length }),
      color: "var(--muted)",
      sample: (row) => rest.reduce((s, id) => s + (row.models[id] ?? 0), 0),
    });
  const info = metricInfo[metric];
  const chartHelp = t(daily ? "chartHintDaily" : "chartHintHourly");
  return (
    <>
      <TrendChart
        title={t("tokenChart")}
        rows={rows}
        daily={daily}
        series={tokens}
        help={chartHelp}
        empty={t("charts:noSamples")}
      />
      <TrendChart
        title={t("messagesChart")}
        rows={rows}
        daily={daily}
        help={chartHelp}
        empty={t("charts:noSamples")}
        series={[
          {
            key: "incoming",
            label: t("userMessages"),
            color: "var(--monitor-series-0)",
            sample: (row) => row.incoming_messages,
          },
          {
            key: "outgoing",
            label: t("assistantReplies"),
            color: "var(--monitor-series-1)",
            sample: (row) => row.outgoing_messages,
          },
        ]}
      />
      <TrendChart
        title={t("charts:title")}
        rows={rows}
        daily={daily}
        unit={info.unit}
        help={t(`charts:${info.label}.hint`)}
        empty={t(`charts:${info.empty}`)}
        series={[...perf].map((id) => ({
          ...modelLine(id),
          sample: (row) => {
            const v = row.model_performance?.[id]?.[metric];
            return v == null ? null : metric === "error_rate" ? v * 100 : v;
          },
        }))}
        controls={
          <SegmentedControl
            label={t("charts:title")}
            value={metric}
            onChange={setMetric}
            options={(
              Object.keys(metricInfo) as (keyof ModelPerformance)[]
            ).map((key) => ({
              value: key,
              label: t(`charts:${metricInfo[key].label}.title`),
            }))}
          />
        }
      />
    </>
  );
}
