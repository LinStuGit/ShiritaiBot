import { useTranslation } from "react-i18next";
import type { ChatContextUsage, ContextUsageSnapshot } from "../api/types";
import "./context-usage.css";

const categories = [
  "messages",
  "mcpTools",
  "tools",
  "system",
  "skills",
] as const;

function UsageBar({
  segments,
  total,
}: {
  segments: { key: string; count: number }[];
  total: number;
}) {
  return (
    <div className="usage-bar" aria-hidden="true">
      {segments
        .filter(({ count }) => count > 0)
        .map(({ key, count }) => (
          <i
            key={key}
            data-part={key}
            style={{ width: Math.min(100, (100 * count) / total) + "%" }}
          />
        ))}
    </div>
  );
}

export function ContextUsageDetails({
  usage,
}: {
  usage?: ChatContextUsage | null;
}) {
  const { t } = useTranslation("composer");
  return (
    <>
      <div className="usage-columns">
        <UsageColumn label="Chat" usage={usage?.modes?.chat} />
        <UsageColumn label="Work" usage={usage?.modes?.work} />
      </div>
      {usage && !usage.modes && (
        <div className="usage-previous">
          <UsageColumn label={t("usage.previous")} usage={usage} />
        </div>
      )}
    </>
  );
}

function UsageColumn({
  label,
  usage,
}: {
  label: string;
  usage?: ContextUsageSnapshot;
}) {
  const { t, i18n } = useTranslation("composer");
  if (!usage?.limit)
    return (
      <div className="usage-details">
        <strong>{label}</strong>
        <span className="usage-caption">{t("usage.empty")}</span>
      </div>
    );
  const { used, limit } = usage;
  const tokens = usage.unit === "tokens";
  const number = new Intl.NumberFormat(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const input = usage.input_tokens ?? (tokens ? used : 0);
  const reserve = Math.min(
    usage.reserved_output ?? 0,
    Math.max(0, limit - used),
  );
  const free = Math.max(0, limit - used - reserve);
  const parts = categories.flatMap((key) => {
    const count = usage.breakdown?.[key];
    return count ? [{ key, count }] : [];
  });
  const segments =
    tokens && parts.length ? parts : [{ key: "used", count: used }];
  function row(
    key: (typeof categories)[number] | "reserved" | "free",
    count: number,
    denominator: number,
    estimated = false,
  ) {
    return (
      <div
        key={key}
        className="usage-row"
        data-part={key}
        title={estimated ? t("usage.estimateHint") : undefined}
      >
        <i aria-hidden="true" />
        <span>{t(`usage.${key}`)}</span>
        <span>
          {estimated && "≈"}
          {number.format(count)}
        </span>
        <span>{percent.format(denominator ? count / denominator : 0)}</span>
      </div>
    );
  }
  return (
    <div className="usage-details">
      <div className="usage-heading">
        <strong>{label}</strong>
        <span title={usage.model}>{usage.model}</span>
      </div>
      <div
        className="usage-summary"
        title={tokens ? t("usage.tokenHint") : t("usage.charHint")}
      >
        <strong>
          {t("usage.used", { percent: percent.format(used / limit) })}
        </strong>
        <span>
          {usage.estimated && "≈"}
          {number.format(used)} / {number.format(limit)}
        </span>
      </div>
      <UsageBar
        segments={[...segments, { key: "reserved", count: reserve }]}
        total={limit}
      />
      <div className="usage-caption">
        {t(tokens ? "usage.window" : "usage.charBudget")}
      </div>
      {tokens && parts.map(({ key, count }) => row(key, count, limit, true))}
      {reserve > 0 && row("reserved", reserve, limit)}
      {row("free", free, limit)}
      {!tokens && usage.input_tokens !== undefined && (
        <>
          <div className="usage-input" title={t("usage.charHint")}>
            <strong>{t("usage.input")}</strong>
            <span>
              {usage.input_estimated && "≈"}
              {number.format(input)}
            </span>
          </div>
          {input > 0 && parts.length > 0 && (
            <UsageBar segments={parts} total={input} />
          )}
          {parts.map(({ key, count }) => row(key, count, input, true))}
        </>
      )}
    </div>
  );
}
