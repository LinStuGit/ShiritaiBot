import { useMemo } from "react";
import { useSyntaxHighlight } from "./HighlightedCode";
import { syntaxLanguage } from "./syntaxLanguages";

type DiffLine = {
  text: string;
  before?: number;
  after?: number;
  oldIndex?: number;
  newIndex?: number;
};
type Hunk = {
  oldPath: string;
  newPath: string;
  lines: DiffLine[];
  before: string[];
  after: string[];
};

function headerPath(line: string) {
  const path = line.slice(4).split("\t")[0];
  return path === "/dev/null" ? "" : path.replace(/^[ab]\//, "");
}

function readPatch(patch: string, path: string) {
  const lines = patch.split(/\r?\n/);
  let oldPath = path,
    newPath = path;
  const makeHunk = (): Hunk => ({
    oldPath,
    newPath,
    lines: [],
    before: [],
    after: [],
  });
  let hunk = makeHunk();
  const chunks = [hunk];
  let before = 0,
    after = 0,
    oldLeft = 0,
    newLeft = 0;
  const hasRanges = lines.some((line) => line.startsWith("@@ "));
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i],
      sign = text[0];
    if (
      !oldLeft &&
      !newLeft &&
      text.startsWith("--- ") &&
      lines[i + 1]?.startsWith("+++ ")
    ) {
      oldPath = headerPath(text);
      newPath = headerPath(lines[i + 1]);
      hunk = makeHunk();
      chunks.push(hunk);
      hunk.lines.push({ text }, { text: lines[++i] });
      continue;
    }
    const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (range) {
      hunk = makeHunk();
      chunks.push(hunk);
      before = Number(range[1]);
      after = Number(range[3]);
      oldLeft = Number(range[2] ?? 1);
      newLeft = Number(range[4] ?? 1);
      hunk.lines.push({ text });
      continue;
    }
    const row: DiffLine = { text };
    if ((oldLeft > 0 || !hasRanges) && (sign === " " || sign === "-")) {
      row.oldIndex = hunk.before.length;
      hunk.before.push(text.slice(1));
      if (hasRanges) {
        row.before = before++;
        oldLeft--;
      }
    }
    if ((newLeft > 0 || !hasRanges) && (sign === " " || sign === "+")) {
      row.newIndex = hunk.after.length;
      hunk.after.push(text.slice(1));
      if (hasRanges) {
        row.after = after++;
        newLeft--;
      }
    }
    hunk.lines.push(row);
  }
  return chunks.filter((chunk) => chunk.lines.length);
}

function pathLanguage(path: string) {
  const basename = path.split(/[\\/]/).at(-1) ?? "";
  return syntaxLanguage(basename.split(".").at(-1) ?? basename);
}

function useColoredLines(lines: string[], path: string) {
  const source = useMemo(() => lines.join("\n"), [lines]);
  const result = useSyntaxHighlight(source, pathLanguage(path));
  return useMemo(
    () => (result?.source === source ? result.html.split("\n") : []),
    [result, source],
  );
}

function DiffHunk({ hunk, numbered }: { hunk: Hunk; numbered: boolean }) {
  // Tokenize each side as a continuous fragment so a deleted line cannot open
  // a comment or string in the added version. Missing context ends at each hunk.
  const oldLines = useColoredLines(hunk.before, hunk.oldPath);
  const newLines = useColoredLines(hunk.after, hunk.newPath);
  return (
    <>
      {hunk.lines.map((line, i) => {
        if (line.oldIndex === undefined && line.newIndex === undefined)
          return (
            <span key={i} className="thread-diff-hunk">
              {line.text}
            </span>
          );
        const html =
          line.newIndex !== undefined
            ? newLines[line.newIndex]
            : oldLines[line.oldIndex!];
        return (
          <span key={i} className="thread-diff-line" data-change={line.text[0]}>
            {numbered && (
              <>
                <i aria-hidden="true">{line.before}</i>
                <i aria-hidden="true">{line.after}</i>
              </>
            )}
            <code className="thread-syntax">
              <span className="thread-diff-sign">{line.text[0]}</span>
              {html === undefined ? (
                line.text.slice(1)
              ) : (
                <span dangerouslySetInnerHTML={{ __html: html }} />
              )}
            </code>
          </span>
        );
      })}
    </>
  );
}

export function DiffCode({
  patch,
  path = "",
  numbered = false,
}: {
  patch: string;
  path?: string;
  numbered?: boolean;
}) {
  const hunks = useMemo(() => readPatch(patch, path), [patch, path]);
  return (
    <pre tabIndex={0} className="thread-diff">
      {hunks.map((hunk, i) => (
        <DiffHunk key={i} hunk={hunk} numbered={numbered} />
      ))}
    </pre>
  );
}
