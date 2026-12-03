import { createHighlighterCore } from "@shikijs/core";
import { createJavaScriptRegexEngine } from "@shikijs/engine-javascript";
import { transformerColorizedBrackets } from "@shikijs/colorized-brackets";
import light from "@shikijs/themes/light-plus";
import dark from "@shikijs/themes/dark-plus";
import type { SyntaxLanguage } from "./syntaxLanguages";

const grammars = {
  typescript: () => import("@shikijs/langs/typescript"),
  javascript: () => import("@shikijs/langs/javascript"),
  tsx: () => import("@shikijs/langs/tsx"),
  jsx: () => import("@shikijs/langs/jsx"),
  python: () => import("@shikijs/langs/python"),
  json: () => import("@shikijs/langs/json"),
  jsonc: () => import("@shikijs/langs/jsonc"),
  html: () => import("@shikijs/langs/html"),
  css: () => import("@shikijs/langs/css"),
  shellscript: () => import("@shikijs/langs/shellscript"),
  powershell: () => import("@shikijs/langs/powershell"),
  yaml: () => import("@shikijs/langs/yaml"),
  toml: () => import("@shikijs/langs/toml"),
  ini: () => import("@shikijs/langs/ini"),
  sql: () => import("@shikijs/langs/sql"),
  go: () => import("@shikijs/langs/go"),
  rust: () => import("@shikijs/langs/rust"),
  java: () => import("@shikijs/langs/java"),
  c: () => import("@shikijs/langs/c"),
  cpp: () => import("@shikijs/langs/cpp"),
  csharp: () => import("@shikijs/langs/csharp"),
  diff: () => import("@shikijs/langs/diff"),
  markdown: () => import("@shikijs/langs/markdown"),
  docker: () => import("@shikijs/langs/docker"),
  xml: () => import("@shikijs/langs/xml"),
} satisfies Record<SyntaxLanguage, () => Promise<unknown>>;

const highlighter = createHighlighterCore({
  themes: [light, dark],
  langs: [],
  engine: createJavaScriptRegexEngine({ forgiving: true }),
});
const brackets = transformerColorizedBrackets();
export type HighlightRequest = {
  id: number;
  language: SyntaxLanguage;
  source: string;
};
export type HighlightReply = { id: number; html: string | null };

self.onmessage = async ({
  data: { id, language, source },
}: MessageEvent<HighlightRequest>) => {
  let html: string | null = null;
  try {
    const syntax = await highlighter;
    if (!syntax.getLoadedLanguages().includes(language))
      await syntax.loadLanguage((await grammars[language]()).default);
    html = syntax.codeToHtml(source, {
      lang: language,
      themes: { light: "light-plus", dark: "dark-plus" },
      defaultColor: false,
      structure: "inline",
      transformers: [
        brackets,
        {
          root(node) {
            // Keep newlines as text inside our existing <pre>, including when selecting across lines.
            node.children = node.children.map((child) =>
              child.type === "element" && child.tagName === "br"
                ? { type: "text", value: "\n" }
                : child,
            );
          },
        },
      ],
    });
  } catch {
    // The caller already displays the source when a grammar cannot be loaded.
  }
  self.postMessage({ id, html } satisfies HighlightReply);
};
