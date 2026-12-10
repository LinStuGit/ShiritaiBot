import ReactMarkdown from "react-markdown";
import { memo } from "react";
import { chatMarkupPlugins } from "../lib/chatMarkup";
import type { ApiClient } from "../api/client";
import { MemeImage } from "./MemeImage";
import i18n from "../i18n";

export default memo(function ChatMarkdown({
  client,
  text,
}: {
  client: ApiClient;
  text: string;
}) {
  return (
    <div className="chat-markdown">
      <ReactMarkdown
        remarkPlugins={chatMarkupPlugins}
        components={{
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          img: ({ src, alt }) => {
            const marker =
              typeof src === "string" &&
              /^\/api\/memes\/(\w{1,40})\/image$/.exec(src);
            return marker ? (
              <MemeImage key={marker[1]} client={client} id={marker[1]} />
            ) : (
              <img
                src={src}
                alt={alt || i18n.t("image")}
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            );
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
