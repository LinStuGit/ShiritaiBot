import { FileCode } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { FileDiff } from "../../api/types";
import { DiffCode } from "./DiffCode";
import { CopyButton } from "./CopyButton";

export function ShellDiff({ file }: { file: FileDiff }) {
  const { t } = useTranslation("chat");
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
      {file.patch && <DiffCode patch={file.patch} path={file.path} numbered />}
      {file.truncated && <small>{t("shell.diffTruncated")}</small>}
    </section>
  );
}
