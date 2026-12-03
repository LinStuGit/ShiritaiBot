import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Upload } from "lucide-react";
import type { PageProps } from "../../../pages/common";
import { ActionDialog } from "../../../ui/workspace";
const accept =
  ".txt,.md,.markdown,.rst,.log,.json,.yaml,.yml,.xml,.csv,.tsv,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx";
export function UploadDocuments({
  client,
  act,
  library,
  limit,
}: PageProps & { library: string; limit: number }) {
  const { t } = useTranslation(["knowledge", "common"]);
  const cache = useQueryClient();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [files, setFiles] = useState<File[]>([]);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !files.length) return;
    setBusy(true);
    try {
      await act(async () => {
        for (const file of files) {
          try {
            await client.uploadKnowledge(file, library);
          } catch (error) {
            await cache.invalidateQueries({ queryKey: ["knowledge", library] });
            throw new Error(
              t("upload.failed", {
                file: file.name,
                error:
                  error instanceof Error
                    ? error.message
                    : t("upload.failedShort"),
              }),
            );
          }
          setFiles((remaining) => remaining.slice(1));
        }
        setOpen(false);
      }, t("upload.done"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ActionDialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) {
          setOpen(value);
          setFiles([]);
        }
      }}
      title={t("upload.submit")}
      closeLabel={t("common:close")}
      trigger={
        <button
          type="button"
          className="primary library-upload"
          title={t("upload.submit")}
          aria-label={t("upload.submit")}
        >
          <Upload size={16} />
          <span>{t("upload.submit")}</span>
        </button>
      }
    >
      <form onSubmit={submit}>
        <label>
          {t("upload.label", { limit })}
          <input
            aria-label={t("upload.files")}
            type="file"
            multiple
            accept={accept}
            disabled={busy}
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          />
        </label>
        <small>{t("upload.formats")}</small>
        {files.length > 0 && (
          <ul>
            {files.map((file, i) => (
              <li key={i}>{file.name}</li>
            ))}
          </ul>
        )}
        <button className="primary" disabled={busy || !files.length}>
          {files.length > 1
            ? t("upload.submitMany", { count: files.length })
            : t("upload.submit")}
        </button>
      </form>
    </ActionDialog>
  );
}
