import { Check, X } from "lucide-react";
import type { ApprovalRecord } from "../api/types";
import { ShieldCheck } from "lucide-react";
import { useModernWorkspace } from "../ui/workspace";
import { formatDateTime } from "../lib/utils";
import i18n from "../i18n";

export function ApprovalCard({
  approval,
  busy,
  onResolve,
}: {
  approval: ApprovalRecord;
  busy: boolean;
  onResolve: (allow: boolean) => void;
}) {
  const modern = useModernWorkspace();
  const actions = (
    <div className="actions">
      <button type="button" disabled={busy} onClick={() => onResolve(false)}>
        <X size={14} />
        {i18n.t("chat:approval.deny")}
      </button>
      <button
        type="button"
        className="primary"
        disabled={busy}
        onClick={() => onResolve(true)}
      >
        <Check size={14} />
        {i18n.t("chat:approval.allowOnce")}
      </button>
    </div>
  );
  if (modern)
    return (
      <article className="inline-approval">
        <details>
          <summary>
            <ShieldCheck size={16} />
            <strong>{approval.tool}</strong>
            <code>
              {typeof approval.args.command === "string"
                ? approval.args.command
                : JSON.stringify(approval.args)}
            </code>
          </summary>
          <small>
            {i18n.t("chat:approval.needsYou", { id: approval.id })} ·{" "}
            {approval.scope}
          </small>
          <pre>{JSON.stringify(approval.args, null, 2)}</pre>
          {approval.reason && <p>{approval.reason}</p>}
          <small>
            {i18n.t("chat:approval.validUntil", {
              time: formatDateTime(approval.expires),
            })}
          </small>
        </details>
        {actions}
      </article>
    );
  return (
    <article className="approval">
      <div>
        <span className="eyebrow">
          {i18n.t("chat:approval.needsYou", { id: approval.id })}
        </span>
        <h3>{approval.tool}</h3>
        <pre>{JSON.stringify(approval.args, null, 2)}</pre>
        <p className="muted">
          {approval.scope} ·{" "}
          {i18n.t("chat:approval.validUntil", {
            time: formatDateTime(approval.expires),
          })}
        </p>
      </div>
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => onResolve(true)}
        >
          <Check size={14} />
          {i18n.t("chat:approval.allowOnce")}
        </button>
        <button type="button" disabled={busy} onClick={() => onResolve(false)}>
          <X size={14} />
          {i18n.t("chat:approval.deny")}
        </button>
      </div>
    </article>
  );
}
