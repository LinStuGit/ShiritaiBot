import { useState, useEffect, useRef } from "react";
import i18n from "../../i18n";
import { smoothLine } from "../../lib/charts";
import { formatBucketTime, formatNumber } from "../../lib/utils";
import type { TokenBucket } from "../../api/types";
export interface Series {
  key: string;
  label: string;
  color: string;
  value: (row: TokenBucket) => number;
}

export function UsageChart({
  title,
  rows,
  series,
  daily,
}: {
  title: string;
  rows: TokenBucket[];
  series: Series[];
  daily: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [focusedSeries, setFocusedSeries] = useState<string | null>(null);
  const [logScale, setLogScale] = useState(false);
  const [logMix, setLogMix] = useState(0);
  const logMixRef = useRef(0);

  useEffect(() => {
    const target = logScale ? 1 : 0;
    const from = logMixRef.current;
    if (from === target) return;

    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      logMixRef.current = target;
      setLogMix(target);
      return;
    }

    const duration = 320;
    const start = performance.now();
    let frameId = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased =
        progress < 0.5
          ? 4 * progress * progress * progress
          : 1 - Math.pow(-2 * progress + 2, 3) / 2;
      const next = from + (target - from) * eased;
      logMixRef.current = next;
      setLogMix(next);
      if (progress < 1) {
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [logScale]);

  const highlighted = series.some((item) => item.key === focusedSeries)
    ? focusedSeries
    : null;
  const lineSeries = [
    ...series.filter((item) => item.key !== highlighted),
    ...series.filter((item) => item.key === highlighted),
  ];
  const seriesClass = (key: string) =>
    `chart-series${highlighted !== null && highlighted !== key ? " is-dimmed" : ""}`;
  const maximum = Math.max(
    1,
    ...rows.map((row) => Math.max(0, ...series.map((item) => item.value(row)))),
  );
  const width = 900;
  const height = 280;
  const labelHeight = 28;
  const logMax = Math.log10(1 + maximum);
  const scaleY = (v: number) => {
    if (v <= 0) return 0;
    const linear = (v / maximum) * height;
    if (logMix === 0) return linear;
    const log = (Math.log10(1 + v) / logMax) * height;
    if (logMix === 1) return log;
    return linear + (log - linear) * logMix;
  };
  const step = width / Math.max(1, rows.length);
  const selected = hover === null ? null : rows[hover];

  return (
    <section className="panel chart-panel">
      <div className="panel-head">
        <h3>{title}</h3>
        <div className="chart-controls">
          <div className="chart-legend">
            {series.map((item) => (
              <button
                type="button"
                key={item.key}
                className={`chart-legend-button${highlighted === item.key ? " is-selected" : ""}${highlighted !== null && highlighted !== item.key ? " is-dimmed" : ""}`}
                aria-pressed={highlighted === item.key}
                title={
                  highlighted === item.key
                    ? i18n.t("dashboard:showAll")
                    : i18n.t("dashboard:highlight", { label: item.label })
                }
                onClick={() =>
                  setFocusedSeries(highlighted === item.key ? null : item.key)
                }
              >
                <i style={{ background: item.color }} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`chart-scale-toggle${logScale ? " is-selected" : ""}`}
            aria-pressed={logScale}
            title={
              logScale
                ? i18n.t("dashboard:toLinear")
                : i18n.t("dashboard:toLog")
            }
            onClick={() => setLogScale((prev) => !prev)}
          >
            {i18n.t("dashboard:logScale")}
          </button>
        </div>
      </div>
      <div className="chart-plot">
        <div
          className="chart-scale"
          aria-hidden="true"
          style={{ bottom: `${(labelHeight / (height + labelHeight)) * 100}%` }}
        >
          <span>{formatNumber(maximum)}</span>
          <span>0</span>
        </div>
        <svg
          className="hourly-chart"
          viewBox={`0 0 ${width} ${height + labelHeight}`}
          role="group"
          aria-label={i18n.t(
            daily ? "dashboard:chartDaily" : "dashboard:chartHourly",
            { title },
          )}
          onMouseLeave={() => setHover(null)}
        >
          {[0, 0.5, 1].map((level) => (
            <line
              key={level}
              x1={0}
              y1={level * height}
              x2={width}
              y2={level * height}
              stroke="currentColor"
              opacity=".12"
            />
          ))}
          {rows.map((row, index) => (
            <g
              key={row.hour}
              tabIndex={0}
              role="img"
              aria-label={`${formatBucketTime(row.hour, daily)} ${series
                .map((item) => `${item.label} ${item.value(row)}`)
                .join(i18n.t("commaSeparator"))}`}
              onMouseEnter={() => setHover(index)}
              onFocus={() => setHover(index)}
              onBlur={() => setHover(null)}
            >
              <rect
                x={index * step}
                y={0}
                width={step}
                height={height}
                fill={index === hover ? "var(--accent-soft)" : "transparent"}
              />
              {series.map((item) => (
                <circle
                  key={item.key}
                  className={seriesClass(item.key)}
                  cx={(index + 0.5) * step}
                  cy={height - scaleY(item.value(row))}
                  r={index === hover ? 4 : rows.length === 1 ? 3 : 0}
                  fill={item.color}
                  stroke="var(--panel)"
                  strokeWidth={1}
                  pointerEvents="none"
                />
              ))}
              {(index === 0 ||
                index === rows.length - 1 ||
                index % Math.ceil(rows.length / 5) === 0) && (
                <text
                  x={index * step + step / 2}
                  y={height + 22}
                  textAnchor={
                    index === 0
                      ? "start"
                      : index === rows.length - 1
                        ? "end"
                        : "middle"
                  }
                  fill="currentColor"
                  fontSize={12}
                >
                  {formatBucketTime(row.hour, daily)}
                </text>
              )}
            </g>
          ))}
          {lineSeries.map((item) => (
            <path
              key={item.key}
              className={seriesClass(item.key)}
              d={smoothLine(
                rows.map((row, index) => ({
                  x: (index + 0.5) * step,
                  y: height - scaleY(item.value(row)),
                })),
              )}
              fill="none"
              stroke={item.color}
              strokeWidth={
                highlighted === null || highlighted === item.key ? 3 : 2
              }
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          ))}
        </svg>
      </div>
      <div className="chart-detail" aria-live="polite">
        {selected ? (
          <>
            <strong>{formatBucketTime(selected.hour, daily)}</strong>
            {series
              .filter((item) => item.value(selected) > 0)
              .map((item) => (
                <span key={item.key} className={seriesClass(item.key)}>
                  <i style={{ background: item.color }} aria-hidden="true" />
                  {item.label} {formatNumber(item.value(selected))}
                </span>
              ))}
          </>
        ) : (
          <span className="muted">
            {i18n.t(
              daily ? "dashboard:chartHintDaily" : "dashboard:chartHintHourly",
            )}
          </span>
        )}
      </div>
    </section>
  );
}
