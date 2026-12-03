import { memo } from "react";
import ReactMarkdown from "react-markdown";
import { useTranslation } from "react-i18next";
import type { ApiClient } from "../../api/client";
import { chatMarkupPlugins } from "../../lib/chatMarkup";
import { MemeImage } from "../../components/MemeImage";
import { CopyButton } from "./CopyButton";

export default memo(function MessageBody({
  client,
  text,
}: {
  client: ApiClient;
  text: string;
}) {
  const { t } = useTranslation(["chat", "common"]);
  return (
    <div className="thread-prose">
      <ReactMarkdown
        remarkPlugins={chatMarkupPlugins}
        components={{
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          img: ({ src, alt }) => {
            const id =
              typeof src === "string" &&
              /^\/api\/memes\/(\w{1,40})\/image$/.exec(src)?.[1];
            return id ? (
              <MemeImage client={client} id={id} />
            ) : (
              <img
                src={src}
                alt={alt || t("common:image")}
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            );
          },
          table: ({ children }) => (
            <div className="overflow-x-auto">
              <table>{children}</table>
            </div>
          ),
          pre: ({ node, children }) => {
            const code = node?.children[0];
            if (code?.type !== "element" || code.tagName !== "code")
              return <pre>{children}</pre>;
            const text = code.children
              .map((part) => (part.type === "text" ? part.value : ""))
              .join("")
              .replace(/\n$/, "");
            const classes = code.properties.className;
            const language = Array.isArray(classes)
              ? classes.find((value) => String(value).startsWith("language-"))
              : undefined;
            return (
              <div className="thread-code">
                <div className="thread-code-head">
                  <span>
                    {language ? String(language).slice(9) : t("timeline.code")}
                  </span>
                  <CopyButton text={text} label={t("timeline.copyCode")} />
                </div>
                <pre tabIndex={0}>{children}</pre>
              </div>
            );
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
