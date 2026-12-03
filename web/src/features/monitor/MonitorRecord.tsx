import type { ReactNode } from "react";
import { formatDateTime } from "../../lib/utils";

export function statusTone(status: string) {
  const parts = status.toLowerCase().split(/[._ -]+/);
  if (
    parts.some((part) =>
      [
        "failed",
        "failure",
        "error",
        "critical",
        "denied",
        "offline",
        "disconnected",
      ].includes(part),
    )
  )
    return "danger";
  if (
    parts.some((part) =>
      [
        "warning",
        "warn",
        "pending",
        "waiting",
        "queued",
        "retry",
        "expired",
        "needs",
      ].includes(part),
    )
  )
    return "warning";
  if (
    parts.some((part) =>
      [
        "success",
        "succeeded",
        "completed",
        "approved",
        "connected",
        "online",
        "ready",
        "ok",
      ].includes(part),
    )
  )
    return "success";
  return "neutral";
}

export function MonitorRecord({
  title,
  status,
  detail,
  time,
  children,
}: {
  title: string;
  status: string;
  detail?: string;
  time?: string;
  children?: ReactNode;
}) {
  return (
    <article className="monitor-record">
      <span
        className="monitor-dot"
        data-tone={statusTone(status)}
        aria-hidden="true"
      />
      <div>
        <header>
          <strong>{title}</strong>
          {time && <time dateTime={time}>{formatDateTime(time)}</time>}
        </header>
        {detail && <p>{detail}</p>}
        {children}
      </div>
    </article>
  );
}
