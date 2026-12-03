import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ApiClient } from "../../../api/client";
import { LoadingBar } from "../../../components/LoadingBar";
export function MemoryEvidence({
  client,
  profile,
  id,
}: {
  client: ApiClient;
  profile: string;
  id: string;
}) {
  const { t } = useTranslation("memory");
  const detail = useQuery({
    queryKey: ["memory-detail", profile, id],
    queryFn: () => client.memory(id, profile),
  });
  if (detail.isPending) return <LoadingBar label={t("loadingDetail")} />;
  if (detail.error)
    return (
      <p role="alert">{t("detailFailed", { error: detail.error.message })}</p>
    );
  const entry = detail.data;
  return (
    <div className="library-evidence">
      {[
        ...(entry.facts ?? []),
        ...(entry.events ?? []),
        ...(entry.items ?? []),
      ].map((line, i) => (
        <p key={i}>{line}</p>
      ))}
      {!!entry.history?.length && (
        <>
          <h3>{t("history")}</h3>
          {entry.history.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </>
      )}
      {entry.evidence?.map((item, i) => (
        <blockquote key={i}>
          {item.quote}
          <small>
            {t("evidenceSource", {
              source: item.source,
              recorded: item.recorded,
            })}
          </small>
        </blockquote>
      ))}
      {entry.resolution && <p>{t("resolution", { text: entry.resolution })}</p>}
    </div>
  );
}
