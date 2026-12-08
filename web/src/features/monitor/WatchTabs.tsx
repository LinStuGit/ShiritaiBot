import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Radio } from "lucide-react";
import type { ApiClient } from "../../api/client";
import { EmptyState } from "../../ui/EmptyState";
import { Details } from "../../components/Details";
import { LoadingBar } from "../../components/LoadingBar";
import { MonitorRecord } from "./MonitorRecord";

export function WatchTabs({
  client,
  children,
}: {
  client: ApiClient;
  children: ReactNode;
}) {
  const { t } = useTranslation("events");
  const [watching, setWatching] = useState(false);
  return (
    <>
      <nav className="actions" aria-label={t("pages")}>
        <button aria-pressed={!watching} onClick={() => setWatching(false)}>
          {t("timeline")}
        </button>
        <button aria-pressed={watching} onClick={() => setWatching(true)}>
          {t("watches")}
        </button>
      </nav>
      {watching ? <WatchList client={client} /> : children}
    </>
  );
}

function WatchList({ client }: { client: ApiClient }) {
  const { t } = useTranslation("events");
  const rows = useQuery({
    queryKey: ["watches"],
    queryFn: () => client.watches(),
    refetchInterval: 4000,
  });
  const [secret, setSecret] = useState<{ id: string; url: string } | null>(
    null,
  );
  const action = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      client.watchAction(id, name),
    onSuccess: async (result, { id }) => {
      if (result?.webhook_url)
        setSecret({
          id,
          url: new URL(result.webhook_url, location.origin).href,
        });
      await rows.refetch();
    },
  });
  return (
    <section aria-label={t("watches")}>
      {rows.isPending && <LoadingBar label={t("watches")} />}
      {(rows.error || action.error) && (
        <p role="alert">{(rows.error || action.error)?.message}</p>
      )}
      {rows.data?.length === 0 && (
        <EmptyState icon={Radio} text={t("noWatches")} />
      )}
      {rows.data?.map((row) => {
        const live = ["active", "paused", "error"].includes(row.status);
        const snapshot = !["event", "webhook"].includes(row.probe.type);
        const operate = (name: string) => action.mutate({ id: row.id, name });
        return (
          <MonitorRecord
            key={row.id}
            title={row.title}
            status={row.status}
            detail={row.last_error || row.scope}
          >
            <p>
              {t(`status.${row.status}`)} · {row.probe.type} · {t("lastOk")}{" "}
              {row.last_ok_at ? new Date(row.last_ok_at).toLocaleString() : "—"}
              {row.needs_baseline && live
                ? ` · ${t("waitingBaseline")}`
                : row.last_result &&
                  ` · ${t(`checkResult.${row.last_result}`)}`}
              {" · "}
              {t("fires")} {row.fires}
              {row.last_fired_at &&
                ` · ${t("lastFired")} ${new Date(row.last_fired_at).toLocaleString()}`}
            </p>
            {live && (
              <fieldset disabled={action.isPending} className="actions">
                {row.status === "active" ? (
                  <button onClick={() => operate("pause")}>{t("pause")}</button>
                ) : (
                  <button onClick={() => operate("resume")}>
                    {t("resume")}
                  </button>
                )}
                {row.status === "active" && snapshot && (
                  <button onClick={() => operate("check")}>{t("check")}</button>
                )}
                {(row.probe.type === "webhook" ||
                  row.probe.type.startsWith("plugin:")) && (
                  <button
                    onClick={() =>
                      window.confirm(t("confirmReset")) &&
                      operate("reset-token")
                    }
                  >
                    {t("resetToken")}
                  </button>
                )}
                <button
                  onClick={() =>
                    window.confirm(t("confirmDelete")) && operate("delete")
                  }
                >
                  {t("delete")}
                </button>
              </fieldset>
            )}
            {secret?.id === row.id && (
              <p>
                <label>
                  {t("newUrl")}{" "}
                  <input
                    readOnly
                    value={secret.url}
                    onFocus={(event) => event.target.select()}
                  />
                </label>{" "}
                <button onClick={() => setSecret(null)}>{t("hide")}</button>
              </p>
            )}
            <Details value={row} />
          </MonitorRecord>
        );
      })}
    </section>
  );
}
