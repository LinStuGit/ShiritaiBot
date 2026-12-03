import { useEffect, useState } from "react";
import type { HighlightRequest, HighlightReply } from "./syntax.worker";
import { syntaxLanguage, type SyntaxLanguage } from "./syntaxLanguages";

let worker: Worker | undefined;
let sequence = 0;
const pending = new Map<number, (html: string | null) => void>();

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL("./syntax.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = ({
      data: { id, html },
    }: MessageEvent<HighlightReply>) => {
      pending.get(id)?.(html);
      pending.delete(id);
    };
    worker.onerror = () => {
      for (const finish of pending.values()) finish(null);
      pending.clear();
      worker?.terminate();
      worker = undefined;
    };
  }
  return worker;
}

export function useSyntaxHighlight(
  source: string,
  language: SyntaxLanguage | undefined,
) {
  const [result, setResult] = useState<{
    source: string;
    language: string;
    html: string;
  } | null>(null);
  useEffect(() => {
    if (!language || !source) return;
    const id = ++sequence;
    // Coalesce rapidly arriving stream fragments before submitting work.
    const timer = window.setTimeout(() => {
      try {
        const highlighter = getWorker();
        pending.set(id, (html) => {
          if (html !== null) setResult({ source, language, html });
        });
        highlighter.postMessage({
          id,
          source,
          language,
        } satisfies HighlightRequest);
      } catch {
        pending.delete(id);
      }
    }, 60);
    return () => {
      window.clearTimeout(timer);
      pending.delete(id);
    };
  }, [source, language]);
  return result?.language === language ? result : null;
}

export function HighlightedCode({
  source,
  label,
}: {
  source: string;
  label: string;
}) {
  const result = useSyntaxHighlight(source, syntaxLanguage(label));
  // Streaming can append plain text to the last completed highlight without a blank frame.
  if (result && source.startsWith(result.source)) {
    return (
      <code className="thread-syntax">
        <span dangerouslySetInnerHTML={{ __html: result.html }} />
        {source.slice(result.source.length)}
      </code>
    );
  }
  return <code className="thread-syntax">{source}</code>;
}
