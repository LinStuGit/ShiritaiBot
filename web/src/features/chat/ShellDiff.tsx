import { FileCode } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { FileDiff } from "../../api/types";
import { CopyButton } from "./CopyButton";

export function ShellDiff({ file }: { file: FileDiff }) {
  const { t } = useTranslation("chat");
  let before = 0,
    after = 0;
  return (
    <section className="thread-code" aria-label={file.path}>
      <div className="thread-code-head">
        <FileCode size={14} />
        <strong>{file.path}</strong>
        <span>
          +{file.added} / −{file.removed}
        </span>
        {file.patch && (
          <CopyButton
            text={file.patch}
            label={t("shell.copyDiff", { path: file.path })}
          />
        )}
      </div>
      {file.patch && (
        <pre tabIndex={0} className="thread-diff">
          {file.patch.split("\n").map((line, index) => {
            const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
            if (hunk) {
              before = Number(hunk[1]);
              after = Number(hunk[2]);
              return (
                <span key={index} className="thread-diff-hunk">
                  {line}
                </span>
              );
            }
            const sign = line[0];
            return (
              <span className="thread-diff-line" data-change={sign} key={index}>
                <i aria-hidden="true">
                  {sign === " " || sign === "-" ? before++ : ""}
                </i>
                <i aria-hidden="true">
                  {sign === " " || sign === "+" ? after++ : ""}
                </i>
                <code>{line}</code>
              </span>
            );
          })}
        </pre>
      )}
      {file.truncated && <small>{t("shell.diffTruncated")}</small>}
    </section>
  );
}
