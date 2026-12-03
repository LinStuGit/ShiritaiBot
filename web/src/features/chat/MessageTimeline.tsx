import { lazy, Suspense, useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ApiClient } from "../../api/client";
import type { HistoryMessage } from "../../api/types";
import { buildTimeline } from "../../lib/timeline";
import { ToolCallRow } from "./ToolCallRow";
import "./thread-messages.css";

const MessageBody = lazy(() => import("./MessageBody"));

function HelpImage({
  client,
  id,
  text,
}: {
  client: ApiClient;
  id: string;
  text: string;
}) {
  const image = useQuery({
    queryKey: ["help-menu-image", id],
    queryFn: () => client.helpMenuImage(id),
    staleTime: Infinity,
    retry: false,
  });
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!image.data) return;
    const next = URL.createObjectURL(image.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [image.data]);
  return url ? (
    <img src={url} alt={text} loading="lazy" />
  ) : (
    <span className="whitespace-pre-wrap">{text}</span>
  );
}

export function MessageTimeline({
  client,
  history,
}: {
  client: ApiClient;
  history: HistoryMessage[];
}) {
  const { t, i18n } = useTranslation("chat");
  return (
    <div className="thread-timeline">
      {buildTimeline(history).map((entry, index) => {
        if (entry.kind === "tools")
          return (
            <div
              key={"tools-" + (entry.seq ?? index)}
              className="grid min-w-0 gap-1"
              aria-label={t("tools.calls")}
            >
              {entry.items.map((item) => (
                <ToolCallRow key={item.call.id} item={item} />
              ))}
            </div>
          );
        const message = entry.message;
        const text =
          (entry.kind === "user"
            ? (message._original_content ??
              message.content?.split("\n<context")[0])
            : message.content) ?? "";
        const elapsed = message._elapsed_seconds;
        return (
          <article
            key={
              message._client_ids?.[0] ??
              message._stream_id ??
              message._seq ??
              index
            }
            className="thread-message"
            data-author={entry.kind}
          >
            {elapsed !== undefined && (
              <small>
                {t("timeline.elapsed", {
                  time: new Intl.NumberFormat(i18n.language, {
                    style: "unit",
                    unit: "second",
                    unitDisplay: "narrow",
                  }).format(elapsed),
                })}
              </small>
            )}
            {message._turn_status === "failed" && (
              <small className="text-[var(--danger)]">
                {t("timeline.failed")}
              </small>
            )}
            {message._help_image ? (
              <HelpImage
                key={message._help_image}
                client={client}
                id={message._help_image}
                text={text}
              />
            ) : (
              <Suspense
                fallback={<span className="whitespace-pre-wrap">{text}</span>}
              >
                <MessageBody client={client} text={text} />
              </Suspense>
            )}
            {"sendFailed" in message && message.sendFailed === true && (
              <small role="status">{t("timeline.sendFailed")}</small>
            )}
          </article>
        );
      })}
    </div>
  );
}
